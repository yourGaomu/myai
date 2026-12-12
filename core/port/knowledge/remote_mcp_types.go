package knowledge

import "time"

const (
	MaxKnowledgeBases = 20
	MaxKnowledgeTopK  = 50
)

type RemoteKnowledgeBase struct {
	ID          string
	Name        string
	Description string
}

type RemoteKnowledgeDocument struct {
	ID          string
	Title       string
	Format      string
	VersionID   string
	PublishedAt *time.Time
}

type RemoteKnowledgeDocumentPage struct {
	Items      []RemoteKnowledgeDocument
	NextCursor string
	Truncated  bool
}

type RemoteKnowledgeCitation struct {
	KnowledgeBaseID string
	ChunkID         string
	VersionID       string
	Revision        int
}

type RemoteKnowledgeChunk struct {
	RemoteKnowledgeCitation
	DocumentID    string
	DocumentTitle string
	Text          string
}

type RemoteKnowledgeSource struct {
	Status          string
	Target          RemoteKnowledgeChunk
	Before          []RemoteKnowledgeChunk
	After           []RemoteKnowledgeChunk
	Truncated       bool
	RequeryRequired bool
	DocumentURL     string
}
