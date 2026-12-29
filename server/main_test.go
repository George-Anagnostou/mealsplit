package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
)

func newTestServer(t *testing.T) http.Handler {
	db, err := openDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return (&server{db: db, web: t.TempDir()}).routes()
}

func call(t *testing.T, h http.Handler, method, path string, body any) *httptest.ResponseRecorder {
	var buf bytes.Buffer
	if body != nil {
		json.NewEncoder(&buf).Encode(body)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(method, path, &buf))
	return rec
}

func mealJSON(id string) map[string]any {
	return map[string]any{
		"id": id, "savedAt": 1000, "title": "Dinner", "date": "2026-12-01",
		"data": map[string]any{"savedAt": 1000, "people": []Contact{{ID: "sam", Name: "Sam"}, {ID: "ana", Name: "Ana"}}, "bill": map[string]any{"id": id, "here": []string{"sam", "ana"}, "items": []any{map[string]any{"id": "a", "who": []string{"sam"}, "cents": 1500}, map[string]any{"id": "b", "who": []string{"ana"}, "cents": 2000}}}},
		"people": []map[string]any{
			{"personId": "sam", "name": "Sam", "shareC": 1500},
			{"personId": "ana", "name": "Ana", "shareC": 2000},
		},
	}
}

func decodeMeal(t *testing.T, rec *httptest.ResponseRecorder) Meal {
	var m Meal
	if err := json.Unmarshal(rec.Body.Bytes(), &m); err != nil {
		t.Fatal(err, rec.Body.String())
	}
	return m
}

func TestSaveListAndPay(t *testing.T) {
	h := newTestServer(t)
	if rec := call(t, h, "PUT", "/api/meals/m1", mealJSON("m1")); rec.Code != 200 {
		t.Fatal(rec.Code, rec.Body.String())
	}
	var meals []Meal
	json.Unmarshal(call(t, h, "GET", "/api/meals", nil).Body.Bytes(), &meals)
	if len(meals) != 1 || len(meals[0].People) != 2 || meals[0].People[0].ShareC != 1500 {
		t.Fatalf("unexpected list: %+v", meals)
	}

	m := decodeMeal(t, call(t, h, "PATCH", "/api/meals/m1/people/sam", map[string]any{"requested": true}))
	if m.People[0].RequestedAt == nil || m.People[0].PaidAt != nil {
		t.Fatalf("requested not recorded: %+v", m.People[0])
	}
	m = decodeMeal(t, call(t, h, "PATCH", "/api/meals/m1/people/sam", map[string]any{"paid": true}))
	if m.People[0].PaidAt == nil || *m.People[0].PaidC != 1500 {
		t.Fatalf("paid not recorded: %+v", m.People[0])
	}

	// Saving the meal again keeps who paid.
	m = decodeMeal(t, call(t, h, "PUT", "/api/meals/m1", mealJSON("m1")))
	if m.People[0].PaidAt == nil {
		t.Fatal("re-saving lost the paid state")
	}
	m = decodeMeal(t, call(t, h, "PATCH", "/api/meals/m1/people/sam", map[string]any{"paid": false}))
	if m.People[0].PaidAt != nil || m.People[0].PaidC != nil {
		t.Fatal("unpaid not cleared")
	}
}

func TestContacts(t *testing.T) {
	h := newTestServer(t)
	call(t, h, "PUT", "/api/contacts/sam", map[string]any{"name": "Sam", "venmo": "sam"})
	call(t, h, "PUT", "/api/contacts/sam", map[string]any{"name": "Samuel", "venmo": "sam"})
	var cs []Contact
	json.Unmarshal(call(t, h, "GET", "/api/contacts", nil).Body.Bytes(), &cs)
	if len(cs) != 1 || cs[0].Name != "Samuel" {
		t.Fatalf("unexpected contacts: %+v", cs)
	}
	call(t, h, "DELETE", "/api/contacts/sam", nil)
	json.Unmarshal(call(t, h, "GET", "/api/contacts", nil).Body.Bytes(), &cs)
	if len(cs) != 0 {
		t.Fatal("contact not deleted")
	}
}

func TestImportIsIdempotent(t *testing.T) {
	h := newTestServer(t)
	payload := map[string]any{
		"contacts": []map[string]any{{"id": "sam", "name": "Sam"}},
		"meals":    []map[string]any{mealJSON("m1")},
	}
	var added map[string]int
	json.Unmarshal(call(t, h, "POST", "/api/import", payload).Body.Bytes(), &added)
	if added["contacts"] != 1 || added["meals"] != 1 {
		t.Fatalf("first import: %v", added)
	}
	call(t, h, "PATCH", "/api/meals/m1/people/ana", map[string]any{"paid": true})
	json.Unmarshal(call(t, h, "POST", "/api/import", payload).Body.Bytes(), &added)
	if added["contacts"] != 0 || added["meals"] != 0 {
		t.Fatalf("second import added data: %v", added)
	}
	m := decodeMeal(t, call(t, h, "GET", "/api/meals/m1", nil))
	if m.People[1].PaidAt == nil {
		t.Fatal("second import reset paid state")
	}
}

func TestStaticApp(t *testing.T) {
	h := newTestServer(t)
	if rec := call(t, h, "GET", "/api/nope", nil); rec.Code != 404 {
		t.Fatal(rec.Code)
	}
}
