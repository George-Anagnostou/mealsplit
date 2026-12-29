package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestManifest(t *testing.T) {
	s := server{web: t.TempDir()}
	if err := os.WriteFile(filepath.Join(s.web, "manifest.webmanifest"), []byte("{}"), 0600); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	s.static(w, httptest.NewRequest("GET", "/manifest.webmanifest", nil))
	if w.Code != 200 || w.Header().Get("Content-Type") != "application/manifest+json" {
		t.Fatal(w.Result())
	}
}

func TestPrivate(t *testing.T) {
	h := privateHandler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}), "me@example.org", "server.example")
	for _, tc := range []struct {
		field, value string
		want         int
	}{
		{"Tailscale-User-Login", "me@example.org", 204},
		{"Tailscale-User-Login", "", 403},
		{"Tailscale-User-Login", "other@example.org", 403},
		{"Tailscale-Funnel-Request", "?1", 403},
		{"X-Forwarded-Host", "server.example:443", 204},
		{"X-Forwarded-Host", "server.example:8443", 403},
		{"X-Forwarded-Proto", "http", 403},
		{"Origin", "https://server.example:8443", 403},
		{"Sec-Fetch-Site", "same-site", 403},
	} {
		r := httptest.NewRequest("PUT", "http://localhost/api/contacts/test", nil)
		r.Header.Set("Tailscale-User-Login", "me@example.org")
		r.Header.Set("X-Forwarded-Host", "server.example")
		r.Header.Set("X-Forwarded-Proto", "https")
		r.Header.Set("Origin", "https://server.example")
		r.Header.Set("Sec-Fetch-Site", "same-origin")
		r.Header.Set(tc.field, tc.value)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != tc.want {
			t.Errorf("%s=%q: got %d, want %d", tc.field, tc.value, w.Code, tc.want)
		}
	}
}
