package main

import (
	"database/sql"
	"path/filepath"
	"testing"
)

func TestUpgradeHistory(t *testing.T) {
	file := filepath.Join(t.TempDir(), "old.db")
	old, err := sql.Open("sqlite", file)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := old.Exec(`CREATE TABLE contacts (id TEXT PRIMARY KEY,name TEXT NOT NULL,venmo TEXT NOT NULL DEFAULT '',contact TEXT NOT NULL DEFAULT '',updated_at INTEGER NOT NULL);
 INSERT INTO contacts (id,name,updated_at) VALUES ('sam','Sam',42)`); err != nil {
		t.Fatal(err)
	}
	old.Close()
	for i := 0; i < 2; i++ {
		db, err := openDB(file)
		if err != nil {
			t.Fatal(err)
		}
		var version, n int
		if err := db.QueryRow("PRAGMA user_version").Scan(&version); err != nil || version != 1 {
			t.Fatal(version, err)
		}
		if err := db.QueryRow("SELECT count(*) FROM contacts WHERE name='Sam'").Scan(&n); err != nil || n != 1 {
			t.Fatal(n, err)
		}
		if i == 1 {
			if _, err := db.Exec("PRAGMA user_version=999"); err != nil {
				t.Fatal(err)
			}
		}
		db.Close()
	}
	if db, err := openDB(file); err == nil {
		db.Close()
		t.Fatal("accepted future schema")
	}
}

func TestRevisedShare(t *testing.T) {
	h := newTestServer(t)
	path := "/api/meals/m"
	m := mealJSON("m")
	call(t, h, "PUT", path, m)
	call(t, h, "PATCH", path+"/people/sam", map[string]bool{"paid": true, "requested": true})
	call(t, h, "DELETE", "/api/contacts/sam", nil)
	m["people"].([]map[string]any)[0]["shareC"] = 1800
	m["data"].(map[string]any)["bill"].(map[string]any)["items"].([]any)[0].(map[string]any)["cents"] = 1800
	p := decodeMeal(t, call(t, h, "PUT", path, m)).People[0]
	if p.RequestedAt != nil || p.PaidAt == nil || p.PaidC == nil || *p.PaidC != 1500 {
		t.Fatal(p)
	}
	m["people"].([]map[string]any)[0]["personId"] = "wrong"
	if r := call(t, h, "PUT", path, m); r.Code != 400 {
		t.Fatal(r.Code)
	}
	p = decodeMeal(t, call(t, h, "PATCH", path+"/people/sam", map[string]bool{"paid": true})).People[0]
	if *p.PaidC != 1800 {
		t.Fatal(p)
	}
}
