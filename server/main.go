// mealsplit-server: serves the built app and keeps history and contacts in SQLite.
// Loopback for local use, or a protected socket behind Tailscale Serve.
package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"flag"
	"io"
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
);
CREATE INDEX IF NOT EXISTS meals_history ON meals(saved_at DESC,id);
CREATE INDEX IF NOT EXISTS contacts_name ON contacts(name,id);
CREATE INDEX IF NOT EXISTS participant_history ON meal_people(person_id,meal_id);`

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
	tx, err := db.Begin()
	if err == nil {
		var version int
		if err = tx.QueryRow("PRAGMA user_version").Scan(&version); err == nil {
			switch version {
			case 0:
				_, err = tx.Exec(schema + "PRAGMA user_version=1;")
			case 1:
				// Current schema.
			default:
				err = errors.New("unsupported database version; check the server release")
			}
		}
		if err == nil {
			err = tx.Commit()
		} else {
			tx.Rollback()
		}
	}
	if err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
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
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<20))
	if decoder.Decode(v) != nil || decoder.Decode(new(any)) != io.EOF {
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
	if err := rows.Err(); err != nil {
		dbFail(w, err)
		return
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

// Fetch both tables at the same SQLite snapshot. Avoid a query per meal,
// and never combine a bill from one revision with payments from another.
func (s *server) readMeals(id string) ([]Meal, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	filter := func(column string) (string, []any) {
		if id != "" {
			return " WHERE " + column + " = ?", []any{id}
		}
		return "", nil
	}
	where, args := filter("id")
	rows, err := tx.Query(`SELECT id, saved_at, title, date, data FROM meals`+where+` ORDER BY saved_at DESC, id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Meal{}
	index := make(map[string]int)
	for rows.Next() {
		var m Meal
		var data string
		if err := rows.Scan(&m.ID, &m.SavedAt, &m.Title, &m.Date, &data); err != nil {
			return nil, err
		}
		m.Data = json.RawMessage(data)
		m.People = []Person{}
		index[m.ID] = len(out)
		out = append(out, m)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	where, args = filter("meal_id")
	people, err := tx.Query(`SELECT meal_id, person_id, name, share_cents, requested_at, paid_at, paid_cents
		FROM meal_people`+where+` ORDER BY rowid`, args...)
	if err != nil {
		return nil, err
	}
	defer people.Close()
	for people.Next() {
		var mealID string
		var p Person
		if err := people.Scan(&mealID, &p.PersonID, &p.Name, &p.ShareC, &p.RequestedAt, &p.PaidAt, &p.PaidC); err != nil {
			return nil, err
		}
		if i, ok := index[mealID]; ok {
			out[i].People = append(out[i].People, p)
		}
	}
	return out, people.Err()
}

func (s *server) listMeals(w http.ResponseWriter, r *http.Request) {
	out, err := s.readMeals("")
	if err != nil {
		dbFail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *server) showMeal(w http.ResponseWriter, r *http.Request) {
	meals, err := s.readMeals(r.PathValue("id"))
	if err != nil {
		dbFail(w, err)
		return
	}
	if len(meals) == 0 {
		fail(w, http.StatusNotFound, "no such meal")
		return
	}
	writeJSON(w, http.StatusOK, meals[0])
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
			ON CONFLICT(meal_id, person_id) DO UPDATE SET name = excluded.name,
			requested_at = CASE WHEN share_cents = excluded.share_cents THEN requested_at END,
			share_cents = excluded.share_cents`,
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
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		if !keep[id] {
			gone = append(gone, id)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, id := range gone {
		if _, err := tx.Exec("DELETE FROM meal_people WHERE meal_id = ? AND person_id = ?", m.ID, id); err != nil {
			return err
		}
	}
	return nil
}

func validMeal(m *Meal) bool {
	var snapshot struct {
		SavedAt int64 `json:"savedAt"`
		Bill    struct {
			ID    string `json:"id"`
			Items []struct {
				ID    string   `json:"id"`
				Name  string   `json:"name"`
				Cents *int64   `json:"cents"`
				Who   []string `json:"who"`
			} `json:"items"`
			Here []string `json:"here"`
		} `json:"bill"`
		People []Contact `json:"people"`
	}
	if m.ID == "" || json.Unmarshal(m.Data, &snapshot) != nil || snapshot.Bill.ID != m.ID ||
		snapshot.SavedAt != m.SavedAt || len(snapshot.Bill.Items) == 0 || snapshot.Bill.Here == nil || snapshot.People == nil {
		return false
	}
	itemIDs := map[string]bool{}
	for _, item := range snapshot.Bill.Items {
		if item.ID == "" || itemIDs[item.ID] || item.Cents == nil || item.Who == nil {
			return false
		}
		itemIDs[item.ID] = true
	}
	// Historical participants are snapshots: removing a contact must not
	// invalidate earlier events. Require one matching ledger row per guest.
	names := map[string]string{}
	for _, c := range snapshot.People {
		if _, duplicate := names[c.ID]; duplicate || c.ID == "" || c.ID == "me" {
			return false
		}
		names[c.ID] = c.Name
	}
	if len(names) != len(m.People) || len(names) != len(snapshot.Bill.Here) {
		return false
	}
	seen := map[string]bool{}
	for _, id := range snapshot.Bill.Here {
		if seen[id] {
			return false
		}
		seen[id] = true
	}
	for _, p := range m.People {
		name, ok := names[p.PersonID]
		if !ok || name != p.Name || !seen[p.PersonID] || (p.PaidC != nil && *p.PaidC < 0) {
			return false
		}
		delete(seen, p.PersonID)
	}
	return true
}

func (s *server) saveMeal(w http.ResponseWriter, r *http.Request) {
	var m Meal
	if !readJSON(w, r, &m) {
		return
	}
	m.ID = r.PathValue("id")
	if !validMeal(&m) {
		fail(w, http.StatusBadRequest, "invalid meal snapshot or participants")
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
	if (in.Requested == nil && in.Paid == nil && in.PaidC == nil) ||
		(in.PaidC != nil && (*in.PaidC < 0 || in.Paid != nil && !*in.Paid)) {
		fail(w, 400, "invalid payment update")
		return
	}
	result, err := s.db.Exec(`UPDATE meal_people SET
		requested_at = CASE ?1 WHEN 1 THEN COALESCE(requested_at,?4) WHEN 0 THEN NULL ELSE requested_at END,
		paid_at = CASE ?2 WHEN 1 THEN COALESCE(paid_at,?4) WHEN 0 THEN NULL ELSE paid_at END,
		paid_cents = CASE ?2 WHEN 1 THEN COALESCE(?3,max(0,share_cents)) WHEN 0 THEN NULL ELSE COALESCE(?3,paid_cents) END
		WHERE meal_id=?5 AND person_id=?6`, in.Requested, in.Paid, in.PaidC, now, mealID, personID)
	if err != nil {
		dbFail(w, err)
		return
	}
	n, err := result.RowsAffected()
	if err != nil {
		dbFail(w, err)
		return
	}
	if n == 0 {
		fail(w, http.StatusNotFound, "no such person on this meal")
		return
	}
	s.showMeal(w, r)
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
	for _, c := range in.Contacts {
		if c.ID == "" || strings.TrimSpace(c.Name) == "" {
			fail(w, 400, "each contact needs an id and name")
			return
		}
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
			f, err := os.Open(name)
			if err != nil {
				http.Error(w, "app unavailable", http.StatusServiceUnavailable)
				return
			}
			defer f.Close()
			http.ServeContent(w, r, "index.html", info.ModTime(), f)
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
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if _, err := s.db.ExecContext(ctx, "SELECT 1 FROM meals LIMIT 1"); err != nil {
			fail(w, http.StatusServiceUnavailable, "database unavailable")
			return
		}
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
	mux.HandleFunc("GET /", s.static)
	return sameOrigin(mux)
}

// Serve forwards the original HTTPS origin through a Unix socket. The private
// handler checks it against the configured name; local mode checks it separately.
func sameOrigin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Cache-Control", "no-store")
		}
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

func localHandler(next http.Handler) http.Handler {
	guard := http.NewCrossOriginProtection().Handler(next)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host, _, _ := net.SplitHostPort(r.Host)
		if host != "localhost" && !net.ParseIP(host).IsLoopback() {
			fail(w, 403, "local requests only")
			return
		}
		guard.ServeHTTP(w, r)
	})
}

func main() {
	private := flag.Bool("private", false, "require a systemd Unix socket and Tailscale Serve owner identity")
	addr := flag.String("addr", "127.0.0.1:8080", "address to listen on")
	dbFile := flag.String("db", "mealsplit.db", "SQLite file")
	web := flag.String("web", "./dist", "built frontend directory")
	flag.Parse()

	if !*private {
		host, _, err := net.SplitHostPort(*addr)
		if err != nil || !net.ParseIP(host).IsLoopback() {
			log.Fatal("local mode requires a loopback IP, e.g. 127.0.0.1:8080")
		}
	}
	db, err := openDB(*dbFile)
	if err != nil {
		log.Fatal(err)
	}
	s := &server{db: db, web: *web}
	srv := &http.Server{
		Addr:              *addr,
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second,
		WriteTimeout: 60 * time.Second, IdleTimeout: 90 * time.Second,
	}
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
		srv.Handler = privateHandler(s.routes(), owner, host)
		log.Fatal(srv.Serve(listener))
	}
	log.Printf("mealsplit on http://%s (db %s, web %s)", *addr, *dbFile, *web)
	srv.Handler = localHandler(s.routes())
	log.Fatal(srv.ListenAndServe())
}
