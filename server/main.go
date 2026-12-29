// mealsplit-server: serves the built app and keeps history and contacts in SQLite.
// Meant to listen on localhost behind "tailscale serve".
package main

import (
	"database/sql"
	"encoding/json"
	"flag"
	"log"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

const schema = `
CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  venmo TEXT NOT NULL DEFAULT '',
  contact TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS meals (
  id TEXT PRIMARY KEY,
  saved_at INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS meal_people (
  meal_id TEXT NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  share_cents INTEGER NOT NULL DEFAULT 0,
  requested_at INTEGER,
  paid_at INTEGER,
  paid_cents INTEGER,
  PRIMARY KEY (meal_id, person_id)
);`

type Contact struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Venmo   string `json:"venmo"`
	Contact string `json:"contact"`
}

// Person is one friend's share of a meal and whether they were asked and paid.
type Person struct {
	PersonID    string `json:"personId"`
	Name        string `json:"name"`
	ShareC      int64  `json:"shareC"`
	RequestedAt *int64 `json:"requestedAt"`
	PaidAt      *int64 `json:"paidAt"`
	PaidC       *int64 `json:"paidC"`
}

// Meal keeps the app's saved meal as JSON, plus each friend's payment state.
type Meal struct {
	ID      string          `json:"id"`
	SavedAt int64           `json:"savedAt"`
	Title   string          `json:"title"`
	Date    string          `json:"date"`
	Data    json.RawMessage `json:"data"`
	People  []Person        `json:"people"`
}

type server struct {
	db  *sql.DB
	web string
}

func openDB(file string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", file+"?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	_, err = db.Exec(schema)
	return db, err
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<20)).Decode(v); err != nil {
		fail(w, http.StatusBadRequest, "invalid JSON")
		return false
	}
	return true
}

func dbFail(w http.ResponseWriter, err error) {
	log.Println(err)
	fail(w, http.StatusInternalServerError, "database error")
}

// ---- contacts ----

func (s *server) listContacts(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.Query("SELECT id, name, venmo, contact FROM contacts ORDER BY name, id")
	if err != nil {
		dbFail(w, err)
		return
	}
	defer rows.Close()
	out := []Contact{}
	for rows.Next() {
		var c Contact
		if err := rows.Scan(&c.ID, &c.Name, &c.Venmo, &c.Contact); err != nil {
			dbFail(w, err)
			return
		}
		out = append(out, c)
	}
	writeJSON(w, http.StatusOK, out)
}

func upsertContact(tx *sql.Tx, c Contact) error {
	_, err := tx.Exec(`INSERT INTO contacts (id, name, venmo, contact, updated_at) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET name = excluded.name, venmo = excluded.venmo,
		contact = excluded.contact, updated_at = excluded.updated_at`,
		c.ID, c.Name, c.Venmo, c.Contact, time.Now().UnixMilli())
	return err
}

func (s *server) saveContact(w http.ResponseWriter, r *http.Request) {
	var c Contact
	if !readJSON(w, r, &c) {
		return
	}
	c.ID = r.PathValue("id")
	if strings.TrimSpace(c.Name) == "" {
		fail(w, http.StatusBadRequest, "name is required")
		return
	}
	tx, err := s.db.Begin()
	if err == nil {
		if err = upsertContact(tx, c); err == nil {
			err = tx.Commit()
		} else {
			tx.Rollback()
		}
	}
	if err != nil {
		dbFail(w, err)
		return
	}
	c2 := c
	writeJSON(w, http.StatusOK, c2)
}

func (s *server) deleteContact(w http.ResponseWriter, r *http.Request) {
	if _, err := s.db.Exec("DELETE FROM contacts WHERE id = ?", r.PathValue("id")); err != nil {
		dbFail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---- meals ----

func (s *server) mealPeople(id string) ([]Person, error) {
	rows, err := s.db.Query(`SELECT person_id, name, share_cents, requested_at, paid_at, paid_cents
		FROM meal_people WHERE meal_id = ? ORDER BY rowid`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Person{}
	for rows.Next() {
		var p Person
		if err := rows.Scan(&p.PersonID, &p.Name, &p.ShareC, &p.RequestedAt, &p.PaidAt, &p.PaidC); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *server) getMeal(id string) (*Meal, error) {
	var m Meal
	var data string
	err := s.db.QueryRow("SELECT id, saved_at, title, date, data FROM meals WHERE id = ?", id).
		Scan(&m.ID, &m.SavedAt, &m.Title, &m.Date, &data)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	m.Data = json.RawMessage(data)
	m.People, err = s.mealPeople(id)
	return &m, err
}

func (s *server) listMeals(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.Query("SELECT id FROM meals ORDER BY saved_at DESC")
	if err != nil {
		dbFail(w, err)
		return
	}
	var ids []string
	for rows.Next() {
		var id string
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	out := []Meal{}
	for _, id := range ids {
		m, err := s.getMeal(id)
		if err != nil {
			dbFail(w, err)
			return
		}
		out = append(out, *m)
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) showMeal(w http.ResponseWriter, r *http.Request) {
	m, err := s.getMeal(r.PathValue("id"))
	if err != nil {
		dbFail(w, err)
		return
	}
	if m == nil {
		fail(w, http.StatusNotFound, "no such meal")
		return
	}
	writeJSON(w, http.StatusOK, m)
}

// saveMealTx stores a meal. Friends' requested/paid state is kept when the meal is saved again.
func saveMealTx(tx *sql.Tx, m Meal) error {
	if _, err := tx.Exec(`INSERT INTO meals (id, saved_at, title, date, data) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET saved_at = excluded.saved_at, title = excluded.title,
		date = excluded.date, data = excluded.data`,
		m.ID, m.SavedAt, m.Title, m.Date, string(m.Data)); err != nil {
		return err
	}
	keep := map[string]bool{}
	for _, p := range m.People {
		keep[p.PersonID] = true
		if _, err := tx.Exec(`INSERT INTO meal_people (meal_id, person_id, name, share_cents) VALUES (?, ?, ?, ?)
			ON CONFLICT(meal_id, person_id) DO UPDATE SET name = excluded.name, share_cents = excluded.share_cents`,
			m.ID, p.PersonID, p.Name, p.ShareC); err != nil {
			return err
		}
	}
	rows, err := tx.Query("SELECT person_id FROM meal_people WHERE meal_id = ?", m.ID)
	if err != nil {
		return err
	}
	var gone []string
	for rows.Next() {
		var id string
		rows.Scan(&id)
		if !keep[id] {
			gone = append(gone, id)
		}
	}
	rows.Close()
	for _, id := range gone {
		if _, err := tx.Exec("DELETE FROM meal_people WHERE meal_id = ? AND person_id = ?", m.ID, id); err != nil {
			return err
		}
	}
	return nil
}

func validMeal(m *Meal) bool {
	return m.ID != "" && len(m.Data) > 0 && json.Valid(m.Data)
}

func (s *server) saveMeal(w http.ResponseWriter, r *http.Request) {
	var m Meal
	if !readJSON(w, r, &m) {
		return
	}
	m.ID = r.PathValue("id")
	if !validMeal(&m) {
		fail(w, http.StatusBadRequest, "meal data is required")
		return
	}
	tx, err := s.db.Begin()
	if err == nil {
		if err = saveMealTx(tx, m); err == nil {
			err = tx.Commit()
		} else {
			tx.Rollback()
		}
	}
	if err != nil {
		dbFail(w, err)
		return
	}
	s.showMeal(w, r)
}

func (s *server) deleteMeal(w http.ResponseWriter, r *http.Request) {
	if _, err := s.db.Exec("DELETE FROM meals WHERE id = ?", r.PathValue("id")); err != nil {
		dbFail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// updatePerson sets or clears requested/paid. paidC defaults to the share when marking paid.
func (s *server) updatePerson(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Requested *bool  `json:"requested"`
		Paid      *bool  `json:"paid"`
		PaidC     *int64 `json:"paidC"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	now := time.Now().UnixMilli()
	mealID, personID := r.PathValue("id"), r.PathValue("person")
	var err error
	if in.Requested != nil {
		var at *int64
		if *in.Requested {
			at = &now
		}
		_, err = s.db.Exec(`UPDATE meal_people SET requested_at = COALESCE(requested_at, ?) WHERE meal_id = ? AND person_id = ?`,
			at, mealID, personID)
		if !*in.Requested {
			_, err = s.db.Exec("UPDATE meal_people SET requested_at = NULL WHERE meal_id = ? AND person_id = ?", mealID, personID)
		}
	}
	if err == nil && in.Paid != nil {
		if *in.Paid {
			_, err = s.db.Exec(`UPDATE meal_people SET paid_at = COALESCE(paid_at, ?), paid_cents = COALESCE(?, paid_cents, share_cents)
				WHERE meal_id = ? AND person_id = ?`, now, in.PaidC, mealID, personID)
		} else {
			_, err = s.db.Exec("UPDATE meal_people SET paid_at = NULL, paid_cents = NULL WHERE meal_id = ? AND person_id = ?", mealID, personID)
		}
	} else if err == nil && in.PaidC != nil {
		_, err = s.db.Exec("UPDATE meal_people SET paid_cents = ? WHERE meal_id = ? AND person_id = ?", *in.PaidC, mealID, personID)
	}
	if err != nil {
		dbFail(w, err)
		return
	}
	m, err := s.getMeal(mealID)
	if err != nil {
		dbFail(w, err)
		return
	}
	if m == nil {
		fail(w, http.StatusNotFound, "no such meal")
		return
	}
	found := false
	for _, p := range m.People {
		found = found || p.PersonID == personID
	}
	if !found {
		fail(w, http.StatusNotFound, "no such person on this meal")
		return
	}
	writeJSON(w, http.StatusOK, m)
}

// ---- import ----

// importData adds contacts and meals from the phone that the server doesn't have yet.
// Running it again changes nothing.
func (s *server) importData(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Contacts []Contact `json:"contacts"`
		Meals    []Meal    `json:"meals"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	for i := range in.Meals {
		if !validMeal(&in.Meals[i]) {
			fail(w, http.StatusBadRequest, "each meal needs an id and data")
			return
		}
	}
	added := map[string]int{"contacts": 0, "meals": 0}
	tx, err := s.db.Begin()
	if err != nil {
		dbFail(w, err)
		return
	}
	for _, c := range in.Contacts {
		if c.ID == "" || strings.TrimSpace(c.Name) == "" {
			continue
		}
		res, err := tx.Exec(`INSERT INTO contacts (id, name, venmo, contact, updated_at) VALUES (?, ?, ?, ?, ?)
			ON CONFLICT(id) DO NOTHING`, c.ID, c.Name, c.Venmo, c.Contact, time.Now().UnixMilli())
		if err != nil {
			tx.Rollback()
			dbFail(w, err)
			return
		}
		if n, _ := res.RowsAffected(); n > 0 {
			added["contacts"]++
		}
	}
	for _, m := range in.Meals {
		var exists int
		if err := tx.QueryRow("SELECT COUNT(*) FROM meals WHERE id = ?", m.ID).Scan(&exists); err != nil {
			tx.Rollback()
			dbFail(w, err)
			return
		}
		if exists > 0 {
			continue
		}
		if err := saveMealTx(tx, m); err != nil {
			tx.Rollback()
			dbFail(w, err)
			return
		}
		for _, p := range m.People {
			if _, err := tx.Exec(`UPDATE meal_people SET requested_at = ?, paid_at = ?, paid_cents = ?
				WHERE meal_id = ? AND person_id = ?`, p.RequestedAt, p.PaidAt, p.PaidC, m.ID, p.PersonID); err != nil {
				tx.Rollback()
				dbFail(w, err)
				return
			}
		}
		added["meals"]++
	}
	if err := tx.Commit(); err != nil {
		dbFail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, added)
}

// ---- static app ----

// static serves the built app, falling back to index.html for app routes.
func (s *server) static(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") {
		fail(w, http.StatusNotFound, "no such endpoint")
		return
	}
	name := filepath.Join(s.web, filepath.FromSlash(path.Clean("/"+r.URL.Path)))
	if info, err := os.Stat(name); err == nil && !info.IsDir() {
		// The isolated service has no system MIME database.
		if filepath.Ext(name) == ".webmanifest" {
			w.Header().Set("Content-Type", "application/manifest+json")
		}
		if strings.HasSuffix(name, "index.html") {
			// ServeFile redirects /index.html to ./, and a redirected response can't be served
			// from the service worker's cache, so write the file directly.
			w.Header().Set("Cache-Control", "no-cache")
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			if f, err := os.Open(name); err == nil {
				defer f.Close()
				http.ServeContent(w, r, "index.html", info.ModTime(), f)
			}
			return
		}
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		http.ServeFile(w, r, name)
		return
	}
	if path.Ext(r.URL.Path) != "" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeFile(w, r, filepath.Join(s.web, "index.html"))
}

func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})
	mux.HandleFunc("GET /api/contacts", s.listContacts)
	mux.HandleFunc("PUT /api/contacts/{id}", s.saveContact)
	mux.HandleFunc("DELETE /api/contacts/{id}", s.deleteContact)
	mux.HandleFunc("GET /api/meals", s.listMeals)
	mux.HandleFunc("GET /api/meals/{id}", s.showMeal)
	mux.HandleFunc("PUT /api/meals/{id}", s.saveMeal)
	mux.HandleFunc("DELETE /api/meals/{id}", s.deleteMeal)
	mux.HandleFunc("PATCH /api/meals/{id}/people/{person}", s.updatePerson)
	mux.HandleFunc("POST /api/import", s.importData)
	mux.HandleFunc("/", s.static)
	return sameOrigin(mux)
}

// sameOrigin rejects writes sent by another site. The app itself is served from this origin.
func sameOrigin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Header.Get("Sec-Fetch-Site") == "cross-site" {
			fail(w, http.StatusForbidden, "cross-site request")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// Only use this handler behind Tailscale Serve on the root-owned Unix socket.
// Serve replaces the identity and forwarded host headers and strips /meals/.
func privateHandler(next http.Handler, owner, host string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'self'")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		if owner == "" || host == "" || r.Header.Get("Tailscale-User-Login") != owner ||
			r.Header.Get("Tailscale-Funnel-Request") != "" ||
			r.Header.Get("X-Forwarded-Proto") != "https" ||
			!strings.EqualFold(strings.TrimSuffix(r.Header.Get("X-Forwarded-Host"), ":443"), host) {
			fail(w, http.StatusForbidden, "private service")
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			origin := r.Header.Get("Origin")
			if origin != "" && origin != "https://"+host {
				fail(w, http.StatusForbidden, "unexpected origin")
				return
			}
			if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" {
				fail(w, http.StatusForbidden, "unexpected request site")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func main() {
	private := flag.Bool("private", false, "require a systemd Unix socket and Tailscale Serve owner identity")
	addr := flag.String("addr", "127.0.0.1:8080", "address to listen on")
	dbFile := flag.String("db", "mealsplit.db", "SQLite file")
	web := flag.String("web", "./dist", "built frontend directory")
	flag.Parse()

	db, err := openDB(*dbFile)
	if err != nil {
		log.Fatal(err)
	}
	s := &server{db: db, web: *web}
	if *private {
		owner, host := os.Getenv("MEALSPLIT_OWNER"), os.Getenv("MEALSPLIT_HOST")
		if owner == "" || host == "" || os.Getenv("LISTEN_FDS") != "1" || os.Getenv("LISTEN_PID") != strconv.Itoa(os.Getpid()) {
			log.Fatal("private mode requires owner, hostname, and one systemd socket")
		}
		f := os.NewFile(3, "mealsplit.socket")
		listener, err := net.FileListener(f)
		f.Close()
		if err != nil {
			log.Fatal(err)
		}
		if listener.Addr().Network() != "unix" {
			log.Fatal("private mode requires a Unix socket")
		}
		srv := &http.Server{
			Handler:           privateHandler(s.routes(), owner, host),
			ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second,
			WriteTimeout: 60 * time.Second, IdleTimeout: 90 * time.Second,
		}
		log.Fatal(srv.Serve(listener))
	}
	log.Printf("mealsplit on http://%s (db %s, web %s)", *addr, *dbFile, *web)
	log.Fatal(http.ListenAndServe(*addr, s.routes()))
}
