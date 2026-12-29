package main

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
)

func TestRejectInvalidWrites(t *testing.T) {
	h := newTestServer(t)
	for _, body := range []string{`{"name":"Sam"} {}`, `{"name":"Sam"}junk`, `{"name":"` + string(bytes.Repeat([]byte("x"), 4<<20)) + `"}`} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest("PUT", "/api/contacts/sam", bytes.NewBufferString(body)))
		if rec.Code != 400 {
			t.Errorf("invalid request: %d", rec.Code)
		}
	}
	for _, data := range []any{nil, []int{}, map[string]string{}, mealJSON("wrong")["data"]} {
		m := mealJSON("a")
		m["data"] = data
		if r := call(t, h, "PUT", "/api/meals/a", m); r.Code != 400 {
			t.Errorf("invalid snapshot: %d", r.Code)
		}
	}
	m := mealJSON("a")
	m["people"] = []Person{{PersonID: "sam"}, {PersonID: "sam"}}
	if r := call(t, h, "POST", "/api/import", map[string]any{"contacts": []Contact{{ID: "sam", Name: "Sam"}}, "meals": []any{m}}); r.Code != 400 {
		t.Fatal(r.Code)
	}
	for _, path := range []string{"/api/contacts", "/api/meals"} {
		if rec := call(t, h, "GET", path, nil); rec.Body.String() != "[]\n" {
			t.Fatal("partial write", rec.Body.String())
		}
	}
}

func TestPaymentPatch(t *testing.T) {
	h := newTestServer(t)
	call(t, h, "PUT", "/api/meals/m", mealJSON("m"))
	patch := func(body any) *httptest.ResponseRecorder { return call(t, h, "PATCH", "/api/meals/m/people/sam", body) }
	for _, bad := range []any{map[string]any{}, map[string]any{"paidC": -1}, map[string]any{"paid": false, "paidC": 1}} {
		if r := patch(bad); r.Code != 400 {
			t.Fatal(r.Code)
		}
	}
	p := decodeMeal(t, patch(map[string]any{"requested": true, "paid": true, "paidC": 250})).People[0]
	if p.RequestedAt == nil || p.PaidAt == nil || *p.PaidC != 250 {
		t.Fatal(p)
	}
	p = decodeMeal(t, patch(map[string]bool{"requested": false})).People[0]
	if p.RequestedAt != nil || p.PaidAt == nil || *p.PaidC != 250 {
		t.Fatal(p)
	}
}

func TestHealthRequiresDatabase(t *testing.T) {
	db, err := openDB(filepath.Join(t.TempDir(), "health.db"))
	if err != nil {
		t.Fatal(err)
	}
	h := (&server{db: db}).routes()
	if r := call(t, h, http.MethodGet, "/api/health", nil); r.Code != 200 || r.Header().Get("Cache-Control") != "no-store" {
		t.Fatal(r)
	}
	db.Close()
	if r := call(t, h, http.MethodGet, "/api/health", nil); r.Code != 503 {
		t.Fatal(r)
	}
}

func TestLoopbackBrowserBoundary(t *testing.T) {
	h := localHandler(newTestServer(t))
	for _, tc := range []struct {
		host, origin string
		want         int
	}{
		{"localhost:4173", "http://localhost:4173", 200},
		{"127.0.0.1:8080", "http://another.example", 403},
		{"unknown.example:8080", "", 403},
	} {
		r := httptest.NewRequest("PUT", "http://"+tc.host+"/api/contacts/x", bytes.NewBufferString(`{"name":"Test"}`))
		r.Header.Set("Origin", tc.origin)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tc.want {
			t.Errorf("%s: %d", tc.host, w.Code)
		}
	}
}
