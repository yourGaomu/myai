package knowledge

import "context"

type KnowledgeMCPService interface {
	ValidateSelected(ctx context.Context, ids []string) error
	ListBases(ctx context.Context) ([]RemoteKnowledgeBase, bool, error)
	ListDocuments(ctx context.Context, selected []string, kbID, query, cursor string) (RemoteKnowledgeDocumentPage, error)
	ReadCitation(ctx context.Context, selected []string, citation RemoteKnowledgeCitation) (RemoteKnowledgeSource, error)
}
