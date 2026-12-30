package mcp

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"unicode"
)

const (
	managedStoreVersion = 1
	maxManagedServers   = 64
	maxManagedStoreSize = 1024 * 1024
)

// ManagedServer is an HTTP MCP declaration added through the authenticated
// management API. API keys are stored only in the Agent's private config area.
type ManagedServer struct {
	Name           string            `json:"name"`
	URL            string            `json:"url"`
	Headers        map[string]string `json:"headers,omitempty"`
	Permission     string            `json:"permission,omitempty"`
	TimeoutSeconds int               `json:"timeout_seconds,omitempty"`
	Disabled       bool              `json:"disabled,omitempty"`
}

func (server ManagedServer) ServerConfig() ServerConfig {
	permission := server.Permission
	if permission == "" {
		permission = "execute"
	}
	return ServerConfig{
		Name: server.Name, URL: server.URL, Headers: cloneEnvironment(server.Headers),
		Permission: permission, TimeoutSeconds: server.TimeoutSeconds, Disabled: server.Disabled,
	}
}

type managedStoreFile struct {
	Version int             `json:"version"`
	Servers []ManagedServer `json:"servers"`
}

// ManagedStore is scoped to a canonical workspace and stored outside it, so a
// read-only application.yaml and a workspace snapshot cannot contain secrets.
type ManagedStore struct {
	path string
	mu   sync.Mutex
}

func NewManagedStore(workspace string) (*ManagedStore, error) {
	if strings.TrimSpace(workspace) == "" {
		return nil, errors.New("mcp workspace is required")
	}
	absolute, err := filepath.Abs(workspace)
	if err != nil {
		return nil, errors.New("cannot resolve mcp workspace")
	}
	root, err := os.UserConfigDir()
	if err != nil {
		return nil, errors.New("cannot locate private MCP configuration directory")
	}
	digest := sha256.Sum256([]byte(filepath.Clean(absolute)))
	path := filepath.Join(root, "myai", "mcp-managed", hex.EncodeToString(digest[:16])+".json")
	return &ManagedStore{path: path}, nil
}

func (store *ManagedStore) List() ([]ManagedServer, error) {
	if store == nil {
		return nil, errors.New("mcp managed store is not configured")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	data, err := store.readLocked()
	if err != nil {
		return nil, err
	}
	return cloneManagedServers(data.Servers), nil
}

func (store *ManagedStore) Upsert(server ManagedServer) error {
	if store == nil {
		return errors.New("mcp managed store is not configured")
	}
	if err := validateManagedServer(server); err != nil {
		return err
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	data, err := store.readLocked()
	if err != nil {
		return err
	}
	for index := range data.Servers {
		if data.Servers[index].Name == server.Name {
			data.Servers[index] = cloneManagedServer(server)
			return store.writeLocked(data)
		}
	}
	if len(data.Servers) >= maxManagedServers {
		return errors.New("too many managed MCP servers")
	}
	data.Servers = append(data.Servers, cloneManagedServer(server))
	return store.writeLocked(data)
}

func (store *ManagedStore) Delete(name string) error {
	if store == nil {
		return errors.New("mcp managed store is not configured")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	data, err := store.readLocked()
	if err != nil {
		return err
	}
	for index := range data.Servers {
		if data.Servers[index].Name == name {
			data.Servers = append(data.Servers[:index], data.Servers[index+1:]...)
			return store.writeLocked(data)
		}
	}
	return errors.New("managed MCP server was not found")
}

func (store *ManagedStore) SetEnabled(name string, enabled bool) error {
	if store == nil {
		return errors.New("mcp managed store is not configured")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	data, err := store.readLocked()
	if err != nil {
		return err
	}
	for index := range data.Servers {
		if data.Servers[index].Name == name {
			data.Servers[index].Disabled = !enabled
			return store.writeLocked(data)
		}
	}
	return errors.New("managed MCP server was not found")
}

func (store *ManagedStore) readLocked() (managedStoreFile, error) {
	data := managedStoreFile{Version: managedStoreVersion, Servers: []ManagedServer{}}
	raw, err := os.ReadFile(store.path)
	if os.IsNotExist(err) {
		return data, nil
	}
	if err != nil {
		return managedStoreFile{}, errors.New("cannot read managed MCP configuration")
	}
	if len(raw) > maxManagedStoreSize {
		return managedStoreFile{}, errors.New("managed MCP configuration is too large")
	}
	decoder := json.NewDecoder(strings.NewReader(string(raw)))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&data); err != nil {
		return managedStoreFile{}, errors.New("managed MCP configuration is invalid")
	}
	if err := decoder.Decode(new(any)); err != io.EOF || data.Version != managedStoreVersion || len(data.Servers) > maxManagedServers {
		return managedStoreFile{}, errors.New("managed MCP configuration is invalid")
	}
	seen := make(map[string]struct{}, len(data.Servers))
	for _, server := range data.Servers {
		if err := validateManagedServer(server); err != nil {
			return managedStoreFile{}, errors.New("managed MCP configuration is invalid")
		}
		if _, exists := seen[server.Name]; exists {
			return managedStoreFile{}, errors.New("managed MCP configuration is invalid")
		}
		seen[server.Name] = struct{}{}
	}
	return data, nil
}

func (store *ManagedStore) writeLocked(data managedStoreFile) error {
	if err := os.MkdirAll(filepath.Dir(store.path), 0o700); err != nil {
		return errors.New("cannot create private MCP configuration directory")
	}
	raw, err := json.Marshal(data)
	if err != nil || len(raw) > maxManagedStoreSize {
		return errors.New("managed MCP configuration is too large")
	}
	temporary, err := os.CreateTemp(filepath.Dir(store.path), ".mcp-managed-*")
	if err != nil {
		return errors.New("cannot write managed MCP configuration")
	}
	temporaryName := temporary.Name()
	defer os.Remove(temporaryName)
	if err := temporary.Chmod(0o600); err != nil {
		_ = temporary.Close()
		return errors.New("cannot protect managed MCP credentials")
	}
	if _, err := temporary.Write(raw); err != nil {
		_ = temporary.Close()
		return errors.New("cannot write managed MCP configuration")
	}
	if err := temporary.Sync(); err != nil {
		_ = temporary.Close()
		return errors.New("cannot save managed MCP configuration")
	}
	if err := temporary.Close(); err != nil {
		return errors.New("cannot close managed MCP configuration")
	}
	if err := os.Rename(temporaryName, store.path); err != nil {
		return errors.New("cannot replace managed MCP configuration")
	}
	return nil
}

func validateManagedServer(server ManagedServer) error {
	if strings.TrimSpace(server.Name) != server.Name || server.Name == "" || len(server.Name) > 128 ||
		strings.ContainsFunc(server.Name, func(r rune) bool { return unicode.IsControl(r) || unicode.Is(unicode.Cf, r) }) {
		return errors.New("invalid managed MCP server name")
	}
	if strings.TrimSpace(server.URL) == "" || len(server.URL) > 2048 {
		return errors.New("managed MCP endpoint is required")
	}
	endpoint, err := url.Parse(server.URL)
	if err != nil || endpoint.Opaque != "" || endpoint.Hostname() == "" || endpoint.User != nil || endpoint.Fragment != "" ||
		(endpoint.Scheme != "http" && endpoint.Scheme != "https") {
		return errors.New("managed MCP endpoint must be an absolute HTTP or HTTPS URL")
	}
	if server.TimeoutSeconds < 0 || server.TimeoutSeconds > 300 {
		return errors.New("invalid managed MCP timeout")
	}
	if server.Permission != "" && server.Permission != "read" && server.Permission != "write" && server.Permission != "execute" {
		return errors.New("invalid managed MCP permission")
	}
	if len(server.Headers) > 16 {
		return errors.New("too many managed MCP HTTP headers")
	}
	for name, value := range server.Headers {
		if !validHTTPHeaderName(name) || len(value) > 8192 || strings.ContainsFunc(value, func(r rune) bool { return r < ' ' && r != '\t' || r == 0x7f }) {
			return errors.New("invalid managed MCP HTTP header")
		}
		switch strings.ToLower(name) {
		case "host", "content-length", "content-type", "accept", "mcp-session-id", "mcp-protocol-version":
			return errors.New("invalid managed MCP HTTP header")
		}
	}
	return nil
}

func cloneManagedServers(source []ManagedServer) []ManagedServer {
	cloned := make([]ManagedServer, len(source))
	for index := range source {
		cloned[index] = cloneManagedServer(source[index])
	}
	return cloned
}

func cloneManagedServer(server ManagedServer) ManagedServer {
	server.Headers = cloneEnvironment(server.Headers)
	return server
}
