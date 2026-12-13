package agent

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/gorilla/websocket"

	catalogcommand "myai/core/application/knowledge/catalog/command"
	documentcommand "myai/core/application/knowledge/document/command"
	querycommand "myai/core/application/knowledge/query/command"
	searchcommand "myai/core/application/knowledge/search/command"
	"myai/core/port/files"
	"myai/core/remote/protocol"
)

func (a *Agent) requireKnowledgeService() error {
	if a.knowledgeService == nil {
		return errors.New("knowledge service is not configured")
	}
	return nil
}

func (a *Agent) handleKnowledgeCatalogList(ctx context.Context, conn *websocket.Conn, message protocol.Message) error {
	if err := a.requireKnowledgeService(); err != nil {
		return err
	}
	payload, err := protocol.DecodePayload[protocol.KnowledgeCatalogListPayload](message)
	if err != nil {
		return fmt.Errorf("decode knowledge catalog list failed: %w", err)
	}
	if remote := a.knowledgeMCP(); remote != nil {
		if _, err := a.uploadOwner(message); err != nil {
			return err
		}
		items, directory, err := remote.ListBases(ctx)
		if err != nil {
			return err
		}
		result := protocol.KnowledgeCatalogResultPayload{
			ReadOnly: true, DocumentCatalog: directory, KnowledgeBases: make([]protocol.KnowledgeBase, 0, len(items)),
		}
		for _, item := range items {
			result.KnowledgeBases = append(result.KnowledgeBases, protocol.KnowledgeBase{
				ID: item.ID, Name: item.Name, Description: item.Description, RAGEnabled: true,
			})
		}
		return a.writeRemoteMessage(conn, protocol.TypeKnowledgeCatalogListResult, message.RequestID, message.SessionID, result)
	}
	result, err := a.knowledgeService.ListCatalog(ctx, payload.IncludeDeleted)
	if err != nil {
		return err
	}
	return a.writeRemoteMessage(conn, protocol.TypeKnowledgeCatalogListResult, message.RequestID, message.SessionID, knowledgeCatalogPayload(result, ""))
}

func (a *Agent) handleKnowledgeCategoryCreate(ctx context.Context, conn *websocket.Conn, message protocol.Message) error {
	payload, err := protocol.DecodePayload[protocol.KnowledgeCategoryCreatePayload](message)
	if err != nil {
		return fmt.Errorf("decode knowledge category create failed: %w", err)
	}
	return a.mutateKnowledgeCatalog(ctx, conn, message, "Category created.", func() error {
		_, err := a.knowledgeService.CreateCategory(ctx, catalogcommand.CreateCategory{Name: payload.Name, ParentID: payload.ParentID, SortOrder: payload.SortOrder})
		return err
	})
}

func (a *Agent) handleKnowledgeCategoryMove(ctx context.Context, conn *websocket.Conn, message protocol.Message) error {
	payload, err := protocol.DecodePayload[protocol.KnowledgeCategoryMovePayload](message)
	if err != nil {
		return fmt.Errorf("decode knowledge category move failed: %w", err)
	}
	return a.mutateKnowledgeCatalog(ctx, conn, message, "Category moved.", func() error {
		_, err := a.knowledgeService.MoveCategory(ctx, catalogcommand.MoveCategory{CategoryID: payload.CategoryID, ParentID: payload.ParentID, SortOrder: payload.SortOrder})
		return err
	})
}

func (a *Agent) handleKnowledgeCategoryDelete(ctx context.Context, conn *websocket.Conn, message protocol.Message) error {
	payload, err := protocol.DecodePayload[protocol.KnowledgeCategoryDeletePayload](message)
	if err != nil {
		return fmt.Errorf("decode knowledge category delete failed: %w", err)
	}
	return a.mutateKnowledgeCatalog(ctx, conn, message, "Category deleted.", func() error {
		return a.knowledgeService.DeleteCategory(ctx, catalogcommand.DeleteCategory{CategoryID: payload.CategoryID, Reason: payload.Reason, Recursive: payload.Recursive})
	})
}

func (a *Agent) handleKnowledgeBaseCreate(ctx context.Context, conn *websocket.Conn, message protocol.Message) error {
	payload, err := protocol.DecodePayload[protocol.KnowledgeBaseCreatePayload](message)
	if err != nil {
		return fmt.Errorf("decode knowledge base create failed: %w", err)
	}
	return a.mutateKnowledgeCatalog(ctx, conn, message, "Knowledge base created.", func() error {
		_, err := a.knowledgeService.CreateKnowledgeBase(ctx, catalogcommand.CreateKnowledgeBase{
			CategoryID: payload.CategoryID, Name: payload.Name, Description: payload.Description,
			RAGEnabled: payload.RAGEnabled, ActiveIndexProfileID: payload.ActiveIndexProfileID,
		})
		return err
	})
}

func (a *Agent) handleKnowledgeBaseUpdate(ctx context.Context, conn *websocket.Conn, message protocol.Message) error {
	payload, err := protocol.DecodePayload[protocol.KnowledgeBaseUpdatePayload](message)
	if err != nil {
		return fmt.Errorf("decode knowledge base update failed: %w", err)
	}
	return a.mutateKnowledgeCatalog(ctx, conn, message, "Knowledge base updated.", func() error {
		_, err := a.knowledgeService.UpdateKnowledgeBase(ctx, catalogcommand.UpdateKnowledgeBase{
			KnowledgeBaseID: payload.KnowledgeBaseID, CategoryID: payload.CategoryID,
			Name: payload.Name, Description: payload.Description, RAGEnabled: payload.RAGEnabled,
			ActiveIndexProfileID: payload.ActiveIndexProfileID,
		})
		return err
	})
}

func (a *Agent) handleKnowledgeBaseDelete(ctx context.Context, conn *websocket.Conn, message protocol.Message) error {
	payload, err := protocol.DecodePayload[protocol.KnowledgeBaseDeletePayload](message)
	if err != nil {
		return fmt.Errorf("decode knowledge base delete failed: %w", err)
	}
	return a.mutateKnowledgeCatalog(ctx, conn, message, "Knowledge base deleted.", func() error {
		return a.knowledgeService.DeleteKnowledgeBase(ctx, catalogcommand.DeleteKnowledgeBase{KnowledgeBaseID: payload.KnowledgeBaseID, Reason: payload.Reason})
	})
}

func (a *Agent) mutateKnowledgeCatalog(ctx context.Context, conn *websocket.Conn, message protocol.Message, responseMessage string, mutate func() error) error {
	if err := a.requireKnowledgeService(); err != nil {
		return err
	}
	a.requestMu.Lock()
	defer a.requestMu.Unlock()
	if err := mutate(); err != nil {
		return err
	}
	result, err := a.knowledgeService.ListCatalog(ctx, false)
	if err != nil {
		return err
	}
	return a.writeRemoteMessage(conn, protocol.TypeKnowledgeCatalogMutationResult, message.RequestID, message.SessionID, knowledgeCatalogPayload(result, responseMessage))
}

func (a *Agent) handleKnowledgeDocumentList(ctx context.Context, conn *websocket.Conn, message protocol.Message) error {
	if err := a.requireKnowledgeService(); err != nil {
		return err
	}
	payload, err := protocol.DecodePayload[protocol.KnowledgeDocumentListPayload](message)
	if err != nil {
		return fmt.Errorf("decode knowledge document list failed: %w", err)
	}
	if remote := a.knowledgeMCP(); remote != nil {
		settings, err := a.knowledgeSessionScope(ctx, message)
		if err != nil {
			return err
		}
		page, err := remote.ListDocuments(ctx, settings.KnowledgeBaseIDs, payload.KnowledgeBaseID, payload.Query, payload.Cursor)
		if err != nil {
			return err
		}
		result := protocol.KnowledgeDocumentListResultPayload{
			KnowledgeBaseID: payload.KnowledgeBaseID, Cursor: payload.Cursor, NextCursor: page.NextCursor,
			Documents: make([]protocol.KnowledgeDocument, 0, len(page.Items)),
		}
		for _, item := range page.Items {
			result.Documents = append(result.Documents, protocol.KnowledgeDocument{
				ID: item.ID, KnowledgeBaseID: payload.KnowledgeBaseID, FileName: item.Title, ContentType: item.Format,
				Status: "ready", PublishedAt: item.PublishedAt, VersionID: item.VersionID,
			})
		}
		return a.writeRemoteMessage(conn, protocol.TypeKnowledgeDocumentListResult, message.RequestID, message.SessionID, result)
	}
	result, err := a.knowledgeService.ListDocuments(ctx, querycommand.Documents{KnowledgeBaseID: payload.KnowledgeBaseID, IncludeDeleted: payload.IncludeDeleted})
	if err != nil {
		return err
	}
	return a.writeRemoteMessage(conn, protocol.TypeKnowledgeDocumentListResult, message.RequestID, message.SessionID, knowledgeDocumentsPayload(payload.KnowledgeBaseID, result))
}

func (a *Agent) handleKnowledgeDocumentIngest(ctx context.Context, conn *websocket.Conn, message protocol.Message) error {
	payload, err := protocol.DecodePayload[protocol.KnowledgeDocumentIngestPayload](message)
	if err != nil {
		return fmt.Errorf("decode knowledge document ingest failed: %w", err)
	}
	return a.mutateKnowledgeDocuments(ctx, conn, message, payload.KnowledgeBaseID, "Document accepted for indexing.", func() error {
		if _, err := a.uploadOwner(message); err != nil {
			return errors.New("knowledge ingest requires an authenticated paired client")
		}
		lookup, ok := a.chatService.(interface {
			LookupSessionAsset(context.Context, string, string) (files.Asset, error)
		})
		if !ok || strings.TrimSpace(message.SessionID) == "" || len(message.SessionID) > 512 || !files.IsSessionAssetID(payload.AssetID) {
			return files.ErrSessionAssetUnavailable
		}
		asset, err := lookup.LookupSessionAsset(ctx, message.SessionID, payload.AssetID)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil || asset.AssetID != payload.AssetID || asset.Size <= 0 {
			return files.ErrSessionAssetUnavailable
		}
		_, err = a.knowledgeService.IngestDocument(ctx, documentcommand.Ingest{KnowledgeBaseID: payload.KnowledgeBaseID, AssetID: asset.AssetID})
		return err
	})
}

func (a *Agent) handleKnowledgeDocumentRetry(ctx context.Context, conn *websocket.Conn, message protocol.Message) error {
	payload, err := protocol.DecodePayload[protocol.KnowledgeDocumentRetryPayload](message)
	if err != nil {
		return fmt.Errorf("decode knowledge document retry failed: %w", err)
	}
	return a.mutateKnowledgeDocuments(ctx, conn, message, payload.KnowledgeBaseID, "Indexing retry accepted.", func() error {
		_, err := a.knowledgeService.RetryDocument(ctx, documentcommand.Retry{JobID: payload.JobID})
		return err
	})
}

func (a *Agent) handleKnowledgeDocumentDelete(ctx context.Context, conn *websocket.Conn, message protocol.Message) error {
	payload, err := protocol.DecodePayload[protocol.KnowledgeDocumentDeletePayload](message)
	if err != nil {
		return fmt.Errorf("decode knowledge document delete failed: %w", err)
	}
	return a.mutateKnowledgeDocuments(ctx, conn, message, payload.KnowledgeBaseID, "Document deleted.", func() error {
		return a.knowledgeService.DeleteDocument(ctx, documentcommand.Delete{DocumentID: payload.DocumentID, Reason: payload.Reason})
	})
}

func (a *Agent) mutateKnowledgeDocuments(ctx context.Context, conn *websocket.Conn, message protocol.Message, knowledgeBaseID string, responseMessage string, mutate func() error) error {
	if err := a.requireKnowledgeService(); err != nil {
		return err
	}
	a.requestMu.Lock()
	defer a.requestMu.Unlock()
	if err := mutate(); err != nil {
		return err
	}
	result, err := a.knowledgeService.ListDocuments(ctx, querycommand.Documents{KnowledgeBaseID: knowledgeBaseID})
	if err != nil {
		return err
	}
	payload := knowledgeDocumentsPayload(knowledgeBaseID, result)
	payload.Message = responseMessage
	return a.writeRemoteMessage(conn, protocol.TypeKnowledgeDocumentMutationResult, message.RequestID, message.SessionID, payload)
}

func (a *Agent) handleKnowledgeProfileList(ctx context.Context, conn *websocket.Conn, message protocol.Message) error {
	if err := a.requireKnowledgeService(); err != nil {
		return err
	}
	payload, err := protocol.DecodePayload[protocol.KnowledgeProfileListPayload](message)
	if err != nil {
		return fmt.Errorf("decode knowledge profile list failed: %w", err)
	}
	if a.knowledgeMCP() != nil {
		return a.writeRemoteMessage(conn, protocol.TypeKnowledgeProfileListResult, message.RequestID, message.SessionID, protocol.KnowledgeProfileListResultPayload{})
	}
	result, err := a.knowledgeService.ListIndexProfiles(ctx, payload.IncludeDeleted)
	if err != nil {
		return err
	}
	return a.writeRemoteMessage(conn, protocol.TypeKnowledgeProfileListResult, message.RequestID, message.SessionID, knowledgeProfilesPayload(result))
}

func (a *Agent) handleKnowledgeSearchPreview(ctx context.Context, conn *websocket.Conn, message protocol.Message) error {
	if err := a.requireKnowledgeService(); err != nil {
		return err
	}
	payload, err := protocol.DecodePayload[protocol.KnowledgeSearchPreviewPayload](message)
	if err != nil {
		return fmt.Errorf("decode knowledge search preview failed: %w", err)
	}
	command := searchcommand.Search{
		Text: payload.Query, KnowledgeBaseIDs: payload.KnowledgeBaseIDs,
		CategoryIDs: payload.CategoryIDs, TopK: payload.TopK, Strict: true,
	}
	if a.knowledgeMCP() != nil {
		settings, err := a.knowledgeSessionScope(ctx, message)
		if err != nil {
			return err
		}
		command.SessionKnowledgeBaseIDs = settings.KnowledgeBaseIDs
	}
	result, err := a.knowledgeService.SearchKnowledge(ctx, command)
	if err != nil {
		return err
	}
	return a.writeRemoteMessage(conn, protocol.TypeKnowledgeSearchPreviewResult, message.RequestID, message.SessionID, knowledgeSearchPayload(payload.Query, result))
}
