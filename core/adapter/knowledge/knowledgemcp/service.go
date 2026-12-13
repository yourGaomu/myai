package knowledgemcp

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	searchcommand "myai/core/application/knowledge/search/command"
	searchresult "myai/core/application/knowledge/search/result"
	domain "myai/core/domain/knowledge"
	"myai/core/mcp"
	knowledgeport "myai/core/port/knowledge"
)

const (
	MaxBases = knowledgeport.MaxKnowledgeBases
	MaxTopK  = knowledgeport.MaxKnowledgeTopK

	catalogTimeout = 15 * time.Second
)

type Error = knowledgeport.RemoteKnowledgeError
type Base = knowledgeport.RemoteKnowledgeBase
type Document = knowledgeport.RemoteKnowledgeDocument
type Citation = knowledgeport.RemoteKnowledgeCitation
type Chunk = knowledgeport.RemoteKnowledgeChunk
type Source = knowledgeport.RemoteKnowledgeSource

type Service struct {
	manager     *mcp.Manager
	allowed     map[string]struct{}
	followToken bool
	spaceID     string
}

var _ knowledgeport.KnowledgeMCPService = (*Service)(nil)

func New(manager *mcp.Manager, scope, spaceID string) (*Service, error) {
	s := &Service{
		manager: manager, allowed: make(map[string]struct{}),
		followToken: strings.TrimSpace(scope) == "token", spaceID: strings.TrimSpace(spaceID),
	}
	if s.spaceID != "" && !validID(s.spaceID) {
		return nil, &Error{Code: "invalid_library_configuration"}
	}
	if s.followToken {
		return s, nil
	}
	for _, id := range strings.FieldsFunc(scope, func(r rune) bool { return r == ',' }) {
		id = strings.ToLower(strings.TrimSpace(id))
		if !validID(id) {
			return nil, &Error{Code: "invalid_library_configuration"}
		}
		s.allowed[id] = struct{}{}
	}
	return s, nil
}

func (s *Service) ValidateSelected(ctx context.Context, ids []string) error {
	if err := s.validateIDs(ids); err != nil || !s.followToken || len(ids) == 0 {
		return err
	}
	bases, _, err := s.ListBases(ctx)
	if err != nil {
		return err
	}
	for _, id := range ids {
		if !slices.ContainsFunc(bases, func(base Base) bool { return base.ID == id }) {
			return &Error{Code: "access_denied"}
		}
	}
	return nil
}

func (s *Service) validateIDs(ids []string) error {
	if len(ids) > MaxBases {
		return &Error{Code: "validation_failed"}
	}
	for _, id := range ids {
		if s.followToken {
			if !validID(id) {
				return &Error{Code: "validation_failed"}
			}
			continue
		}
		if _, ok := s.allowed[id]; !ok {
			return &Error{Code: "access_denied"}
		}
	}
	return nil
}

func (s *Service) checkScope(selected, requested []string) error {
	// Knowledge checks the Token again on every content request. Do not fetch
	// the whole catalog for each search or source read.
	if err := s.validateIDs(requested); err != nil {
		return err
	}
	for _, id := range requested {
		if !slices.Contains(selected, id) {
			return &Error{Code: "access_denied"}
		}
	}
	return nil
}

func (s *Service) ListBases(ctx context.Context) ([]Base, bool, error) {
	if !s.followToken && len(s.allowed) == 0 {
		return []Base{}, false, nil
	}
	ctx, cancel := context.WithTimeout(ctx, catalogTimeout)
	defer cancel()
	lease, err := s.acquire(ctx)
	if err != nil {
		return nil, false, err
	}
	defer lease.Close()
	bases := make([]Base, 0, len(s.allowed))
	seen := make(map[string]bool)
	cursors := map[string]bool{}
	list := Page[wireBase]{}
	limit := 20
	for {
		cursor := list.NextCursor
		for {
			list = Page[wireBase]{}
			if err := call(ctx, lease, "list_knowledge_bases", map[string]any{"cursor": cursor, "page_size": limit}, &list); err != nil {
				return nil, false, err
			}
			if !list.Truncated {
				break
			}
			if limit == 1 {
				if len(list.Items) == 1 {
					// Only the description was shortened; no library was dropped.
					break
				}
				return nil, false, &Error{Code: "response_budget_exceeded"}
			}
			limit = max(1, limit/2)
		}
		for _, item := range list.Items {
			if !validID(item.ID) {
				return nil, false, &Error{Code: "invalid_response"}
			}
			if _, allowed := s.allowed[item.ID]; (s.followToken || allowed) && !seen[item.ID] {
				seen[item.ID] = true
				bases = append(bases, Base{ID: item.ID, Name: item.Name, Description: item.Description})
			}
		}
		if list.NextCursor == "" || (!s.followToken && len(bases) == len(s.allowed)) {
			return bases, lease.HasTool("list_knowledge_documents"), nil
		}
		if cursors[list.NextCursor] {
			return nil, false, &Error{Code: "invalid_response"}
		}
		cursors[list.NextCursor] = true
	}
}

func (s *Service) ListDocuments(ctx context.Context, selected []string, kbID, query, cursor string) (knowledgeport.RemoteKnowledgeDocumentPage, error) {
	if err := s.checkScope(selected, []string{kbID}); err != nil {
		return knowledgeport.RemoteKnowledgeDocumentPage{}, err
	}
	if utf8.RuneCountInString(query) > 200 || (cursor != "" && !validID(cursor)) {
		return knowledgeport.RemoteKnowledgeDocumentPage{}, &Error{Code: "validation_failed"}
	}
	lease, err := s.acquire(ctx)
	if err != nil {
		return knowledgeport.RemoteKnowledgeDocumentPage{}, err
	}
	defer lease.Close()
	var response Page[wireDocument]
	err = call(ctx, lease, "list_knowledge_documents", map[string]any{
		"kb_id": kbID, "q": query, "cursor": cursor, "page_size": 20,
	}, &response)
	if err != nil {
		return knowledgeport.RemoteKnowledgeDocumentPage{}, err
	}
	if response.NextCursor == cursor && cursor != "" || response.Truncated && response.NextCursor == "" {
		return knowledgeport.RemoteKnowledgeDocumentPage{}, &Error{Code: "invalid_response"}
	}
	if response.NextCursor != "" && !validID(response.NextCursor) {
		return knowledgeport.RemoteKnowledgeDocumentPage{}, &Error{Code: "invalid_response"}
	}
	result := knowledgeport.RemoteKnowledgeDocumentPage{Items: make([]Document, 0, len(response.Items)), NextCursor: response.NextCursor, Truncated: response.Truncated}
	for _, item := range response.Items {
		if !validID(item.ID) || !validID(item.VersionID) {
			return knowledgeport.RemoteKnowledgeDocumentPage{}, &Error{Code: "invalid_response"}
		}
		result.Items = append(result.Items, Document{ID: item.ID, Title: item.Title, Format: item.Format, VersionID: item.VersionID, PublishedAt: item.PublishedAt})
	}
	return result, nil
}

func (s *Service) Search(ctx context.Context, command searchcommand.Search) (searchresult.Search, error) {
	ids := command.KnowledgeBaseIDs
	if len(ids) == 0 {
		ids = command.SessionKnowledgeBaseIDs
	}
	if len(command.CategoryIDs) > 0 {
		return searchresult.Search{}, &Error{Code: "validation_failed"}
	}
	if err := s.checkScope(command.SessionKnowledgeBaseIDs, ids); err != nil {
		return searchresult.Search{}, err
	}
	if len(ids) == 0 {
		return searchresult.Search{Hits: []domain.RetrievalHit{}}, nil
	}
	if command.Text == "" || utf8.RuneCountInString(command.Text) > 1000 {
		return searchresult.Search{}, &Error{Code: "validation_failed"}
	}
	lease, err := s.acquire(ctx)
	if err != nil {
		return searchresult.Search{}, err
	}
	defer lease.Close()
	var response struct {
		Hits []struct {
			wireChunk
			VersionNumber int64    `json:"version_number"`
			HeadingPath   []string `json:"heading_path"`
			Score         float64  `json:"score"`
			Locator       struct {
				Source struct {
					Page int `json:"page"`
				} `json:"source"`
			} `json:"locator"`
		} `json:"hits"`
		Truncated bool `json:"truncated"`
	}
	if err := call(ctx, lease, "search_knowledge", map[string]any{
		"kb_ids": ids, "query": command.Text, "top_k": min(MaxTopK, max(1, command.TopK)),
	}, &response); err != nil {
		return searchresult.Search{}, err
	}
	result := searchresult.Search{Hits: make([]domain.RetrievalHit, 0, len(response.Hits))}
	result.Diagnostics.ResolvedKnowledgeBaseIDs = slices.Clone(ids)
	if response.Truncated {
		result.Diagnostics.Warnings = []string{"知识库响应已截断。"}
	}
	for index, hit := range response.Hits {
		chunk := toChunk(hit.wireChunk)
		if !slices.Contains(ids, chunk.KnowledgeBaseID) || !validID(chunk.ChunkID) || !validID(chunk.DocumentID) ||
			!validID(chunk.VersionID) || chunk.Revision < 1 {
			return searchresult.Search{}, &Error{Code: "invalid_response"}
		}
		location := strings.Join(hit.HeadingPath, " / ")
		if hit.Locator.Source.Page > 0 {
			location = strings.TrimSuffix("第 "+strconv.Itoa(hit.Locator.Source.Page)+" 页 / "+location, " / ")
		}
		result.Hits = append(result.Hits, domain.RetrievalHit{
			KnowledgeBaseID: chunk.KnowledgeBaseID, DocumentID: chunk.DocumentID, ChunkID: chunk.ChunkID,
			VersionID: chunk.VersionID, Revision: chunk.Revision, DocumentVersion: hit.VersionNumber,
			Text: chunk.Text, SourceName: chunk.DocumentTitle, SourceLocation: location,
			Origin: domain.RetrievalOriginRemote, Score: hit.Score, Rank: index + 1,
		})
	}
	return result, nil
}

func (s *Service) ReadCitation(ctx context.Context, selected []string, citation Citation) (Source, error) {
	if err := s.checkScope(selected, []string{citation.KnowledgeBaseID}); err != nil {
		return Source{}, err
	}
	if !validID(citation.ChunkID) || (citation.VersionID != "" && !validID(citation.VersionID)) || citation.Revision < 0 {
		return Source{}, &Error{Code: "validation_failed"}
	}
	lease, err := s.acquire(ctx)
	if err != nil {
		return Source{}, err
	}
	defer lease.Close()
	args := wireCitation{KBID: citation.KnowledgeBaseID, ChunkID: citation.ChunkID, VersionID: citation.VersionID, Revision: citation.Revision}
	var result wireSource
	if lease.HasTool("read_chunk_context") {
		args.Before, args.After = 1, 1
		err = call(ctx, lease, "read_chunk_context", args, &result)
	} else {
		var response struct {
			wireChunk
			Status          string `json:"status"`
			Truncated       bool   `json:"truncated"`
			RequeryRequired bool   `json:"requery_required"`
		}
		err = call(ctx, lease, "read_source", args, &response)
		result = wireSource{Status: response.Status, Target: response.wireChunk, Truncated: response.Truncated, RequeryRequired: response.RequeryRequired}
	}
	if err != nil {
		var remoteError *Error
		if errors.As(err, &remoteError) && remoteError.Code == "source_changed" {
			return Source{Status: "source_changed", RequeryRequired: true}, nil
		}
		return Source{}, err
	}
	if result.Status == "" {
		result.Status = "current"
	}
	source := toSource(result)
	// A replaced version can legitimately return only status, without a target.
	if source.RequeryRequired && source.Status == "source_changed" {
		return Source{Status: source.Status, RequeryRequired: true}, nil
	}
	if source.Target.KnowledgeBaseID != citation.KnowledgeBaseID || source.Target.ChunkID != citation.ChunkID ||
		!validID(source.Target.DocumentID) || !validID(source.Target.VersionID) {
		return Source{}, &Error{Code: "invalid_response"}
	}
	for _, adjacent := range [][]Chunk{source.Before, source.After} {
		for _, chunk := range adjacent {
			if chunk.KnowledgeBaseID != citation.KnowledgeBaseID || chunk.DocumentID != source.Target.DocumentID || chunk.VersionID != source.Target.VersionID {
				return Source{}, &Error{Code: "invalid_response"}
			}
		}
	}
	source.DocumentURL = s.documentURL(lease.Endpoint(), source.Target)
	return source, nil
}

func (s *Service) documentURL(endpoint string, chunk Chunk) string {
	if s.spaceID == "" || !validID(chunk.DocumentID) || !validID(chunk.VersionID) {
		return ""
	}
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "https" || u.Host == "" {
		return ""
	}
	u = &url.URL{Scheme: "https", Host: u.Host,
		Path: "/s/" + s.spaceID + "/kb/" + chunk.KnowledgeBaseID + "/documents/" + chunk.DocumentID}
	u.RawQuery = url.Values{"tab": {"chunks"}, "version": {chunk.VersionID}, "chunk": {chunk.ChunkID}}.Encode()
	return u.String()
}

func (s *Service) acquire(ctx context.Context) (*mcp.ServerLease, error) {
	if s == nil || s.manager == nil {
		return nil, &Error{Code: "unavailable"}
	}
	lease, err := s.manager.AcquireServer(ctx, mcp.KnowledgeServerName)
	if err != nil {
		return nil, &Error{Code: "unavailable"}
	}
	return lease, nil
}

func call(ctx context.Context, lease *mcp.ServerLease, name string, args, output any) error {
	if !lease.HasTool(name) {
		return &Error{Code: "tool_forbidden"}
	}
	encoded, err := json.Marshal(args)
	if err != nil {
		return &Error{Code: "validation_failed"}
	}
	response, err := lease.CallTool(ctx, name, encoded)
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		var status *mcp.HTTPStatusError
		if errors.As(err, &status) && status.Status == http.StatusUnauthorized {
			return &Error{Code: "authentication_failed"}
		}
		return &Error{Code: "unavailable"}
	}
	if response.IsError {
		var result struct {
			Code string `json:"error_code"`
		}
		_ = json.Unmarshal(response.StructuredContent, &result)
		if result.Code == "" {
			result.Code = "unavailable"
		}
		return &Error{Code: result.Code}
	}
	if json.Unmarshal(response.StructuredContent, output) != nil || string(response.StructuredContent) == "null" {
		return &Error{Code: "invalid_response"}
	}
	return nil
}

func validID(id string) bool {
	parsed, err := uuid.Parse(id)
	return err == nil && parsed != uuid.Nil && strings.EqualFold(parsed.String(), id)
}

func toChunk(chunk wireChunk) Chunk {
	return Chunk{
		RemoteKnowledgeCitation: Citation{KnowledgeBaseID: chunk.KBID, ChunkID: chunk.ChunkID, VersionID: chunk.VersionID, Revision: chunk.Revision},
		DocumentID:              chunk.DocumentID, DocumentTitle: chunk.DocumentTitle, Text: chunk.Text,
	}
}

func toSource(source wireSource) Source {
	result := Source{Status: source.Status, Target: toChunk(source.Target), Truncated: source.Truncated,
		RequeryRequired: source.RequeryRequired, DocumentURL: source.DocumentURL}
	result.Before = make([]Chunk, 0, len(source.Before))
	for _, chunk := range source.Before {
		result.Before = append(result.Before, toChunk(chunk))
	}
	result.After = make([]Chunk, 0, len(source.After))
	for _, chunk := range source.After {
		result.After = append(result.After, toChunk(chunk))
	}
	return result
}

type Page[T any] struct {
	Items      []T    `json:"items"`
	NextCursor string `json:"next_cursor"`
	Truncated  bool   `json:"truncated"`
}

type wireBase struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
}

type wireDocument struct {
	ID          string     `json:"document_id"`
	Title       string     `json:"title"`
	Format      string     `json:"format"`
	VersionID   string     `json:"version_id"`
	PublishedAt *time.Time `json:"published_at"`
}

type wireCitation struct {
	KBID      string `json:"kb_id"`
	ChunkID   string `json:"chunk_id"`
	VersionID string `json:"version_id,omitempty"`
	Revision  int    `json:"revision,omitempty"`
	Before    int    `json:"before,omitempty"`
	After     int    `json:"after,omitempty"`
}

type wireChunk struct {
	KBID          string `json:"kb_id"`
	ChunkID       string `json:"chunk_id"`
	VersionID     string `json:"version_id,omitempty"`
	Revision      int    `json:"revision,omitempty"`
	DocumentID    string `json:"document_id"`
	DocumentTitle string `json:"document_title"`
	Text          string `json:"text"`
}

type wireSource struct {
	Status          string      `json:"status"`
	Target          wireChunk   `json:"target"`
	Before          []wireChunk `json:"before"`
	After           []wireChunk `json:"after"`
	Truncated       bool        `json:"truncated"`
	RequeryRequired bool        `json:"requery_required"`
	DocumentURL     string      `json:"document_url"`
}
