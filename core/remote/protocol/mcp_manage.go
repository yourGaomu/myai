package protocol

import (
	"errors"
	"net/url"
	"strings"
	"unicode"
	"unicode/utf8"
)

const MCPManageMaxRequestBytes = 16 * 1024

type MCPManagePayload struct {
	Action  string                 `json:"action"`
	Name    string                 `json:"name,omitempty"`
	Enabled *bool                  `json:"enabled,omitempty"`
	Server  *MCPManagedServerInput `json:"server,omitempty"`
}

type MCPManagedServerInput struct {
	Name           string `json:"name"`
	URL            string `json:"url"`
	Authentication string `json:"authentication"` // none, bearer, header
	HeaderName     string `json:"header_name,omitempty"`
	APIKey         string `json:"api_key,omitempty"`
	Permission     string `json:"permission,omitempty"`
	Enabled        bool   `json:"enabled"`
}

type MCPManagedServerSummary struct {
	Name                 string `json:"name"`
	URL                  string `json:"url"`
	Enabled              bool   `json:"enabled"`
	Permission           string `json:"permission"`
	Authentication       string `json:"authentication"`
	HeaderName           string `json:"header_name,omitempty"`
	CredentialConfigured bool   `json:"credential_configured"`
}

type MCPManageResultPayload struct {
	Action    string                    `json:"action"`
	Servers   []MCPManagedServerSummary `json:"servers,omitempty"`
	ToolCount int                       `json:"tool_count,omitempty"`
	Message   string                    `json:"message,omitempty"`
}

func (payload MCPManagePayload) Validate() error {
	switch payload.Action {
	case "list":
		if payload.Name != "" || payload.Enabled != nil || payload.Server != nil {
			return errors.New("invalid MCP management request")
		}
	case "test", "save":
		if payload.Name != "" || payload.Enabled != nil || payload.Server == nil {
			return errors.New("invalid MCP management request")
		}
		if err := payload.Server.validate(); err != nil {
			return err
		}
	case "set_enabled":
		if !validManagedMCPName(payload.Name) || payload.Enabled == nil || payload.Server != nil {
			return errors.New("invalid MCP management request")
		}
	case "delete":
		if !validManagedMCPName(payload.Name) || payload.Enabled != nil || payload.Server != nil {
			return errors.New("invalid MCP management request")
		}
	default:
		return errors.New("invalid MCP management action")
	}
	return nil
}

func (server MCPManagedServerInput) validate() error {
	if !validManagedMCPName(server.Name) || len(server.URL) > 2048 || strings.TrimSpace(server.URL) != server.URL ||
		len(server.APIKey) > 8192 || strings.ContainsFunc(server.APIKey, func(r rune) bool { return r < ' ' && r != '\t' || r == 0x7f }) {
		return errors.New("invalid managed MCP server")
	}
	endpoint, err := url.Parse(server.URL)
	if err != nil || endpoint.Opaque != "" || endpoint.Hostname() == "" || endpoint.User != nil || endpoint.Fragment != "" ||
		(endpoint.Scheme != "http" && endpoint.Scheme != "https") {
		return errors.New("MCP endpoint must be an absolute HTTP or HTTPS URL")
	}
	if server.Permission != "" && server.Permission != "read" && server.Permission != "write" && server.Permission != "execute" {
		return errors.New("invalid managed MCP permission")
	}
	switch server.Authentication {
	case "none":
		if server.APIKey != "" || server.HeaderName != "" {
			return errors.New("authentication fields are not valid for this MCP server")
		}
	case "bearer":
		if server.APIKey == "" || server.HeaderName != "" {
			return errors.New("Bearer authentication requires an API key")
		}
	case "header":
		if server.APIKey == "" || !validManagedMCPHeader(server.HeaderName) {
			return errors.New("custom header authentication requires a header name and API key")
		}
	default:
		return errors.New("invalid MCP authentication mode")
	}
	return nil
}

func validManagedMCPName(value string) bool {
	return value != "" && len(value) <= 128 && strings.TrimSpace(value) == value && utf8.ValidString(value) &&
		!strings.ContainsFunc(value, func(r rune) bool { return unicode.IsControl(r) || unicode.Is(unicode.Cf, r) })
}

func validManagedMCPHeader(value string) bool {
	if value == "" {
		return false
	}
	for _, character := range value {
		if character >= 'a' && character <= 'z' || character >= 'A' && character <= 'Z' || character >= '0' && character <= '9' || strings.ContainsRune("!#$%&'*+-.^_`|~", character) {
			continue
		}
		return false
	}
	switch strings.ToLower(value) {
	case "host", "content-length", "content-type", "accept", "mcp-session-id", "mcp-protocol-version":
		return false
	}
	return true
}
