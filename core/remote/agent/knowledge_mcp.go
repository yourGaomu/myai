package agent

import (
	"context"
	"errors"
	"strings"

	"github.com/gorilla/websocket"

	knowledgeport "myai/core/port/knowledge"
	"myai/core/remote/protocol"
	"myai/core/session"
)

func (a *Agent) knowledgeMCP() knowledgeport.KnowledgeMCPService {
	if provider, ok := a.knowledgeService.(interface {
		KnowledgeMCP() knowledgeport.KnowledgeMCPService
	}); ok {
		return provider.KnowledgeMCP()
	}
	return nil
}

func (a *Agent) knowledgeSessionScope(ctx context.Context, message protocol.Message) (session.RAGSettings, error) {
	if _, err := a.uploadOwner(message); err != nil {
		return session.RAGSettings{}, &knowledgeport.RemoteKnowledgeError{Code: "access_denied"}
	}
	sessionID := strings.TrimSpace(message.SessionID)
	if sessionID == "" {
		return session.RAGSettings{}, &knowledgeport.RemoteKnowledgeError{Code: "access_denied"}
	}
	view, err := a.chatService.SessionPreferencesForSession(ctx, sessionID)
	if err != nil {
		return session.RAGSettings{}, err
	}
	return view.RAGSettings, nil
}

func (a *Agent) handleKnowledgeSourceRead(ctx context.Context, conn *websocket.Conn, message protocol.Message) error {
	remote := a.knowledgeMCP()
	if remote == nil {
		return errors.New("当前 Agent 未启用 Knowledge MCP。")
	}
	input, err := protocol.DecodePayload[protocol.KnowledgeSourceReadPayload](message)
	if err != nil {
		return &knowledgeport.RemoteKnowledgeError{Code: "validation_failed"}
	}
	scope, err := a.knowledgeSessionScope(ctx, message)
	if err != nil {
		return err
	}
	citation := knowledgeport.RemoteKnowledgeCitation{
		KnowledgeBaseID: input.KnowledgeBaseID, ChunkID: input.ChunkID,
		VersionID: input.VersionID, Revision: input.Revision,
	}
	result, err := remote.ReadCitation(ctx, scope.KnowledgeBaseIDs, citation)
	if err != nil {
		return err
	}
	return a.writeRemoteMessage(conn, protocol.TypeKnowledgeSourceReadResult, message.RequestID, message.SessionID, knowledgeSourcePayload(result))
}

func knowledgeSourcePayload(source knowledgeport.RemoteKnowledgeSource) protocol.KnowledgeSourceReadResultPayload {
	result := protocol.KnowledgeSourceReadResultPayload{
		Status: source.Status, Truncated: source.Truncated, RequeryRequired: source.RequeryRequired,
		DocumentURL: source.DocumentURL,
	}
	if source.Target != (knowledgeport.RemoteKnowledgeChunk{}) {
		result.Target = knowledgeSourceChunkPayload(source.Target)
	}
	for _, chunk := range source.Before {
		result.Before = append(result.Before, *knowledgeSourceChunkPayload(chunk))
	}
	for _, chunk := range source.After {
		result.After = append(result.After, *knowledgeSourceChunkPayload(chunk))
	}
	return result
}

func knowledgeSourceChunkPayload(chunk knowledgeport.RemoteKnowledgeChunk) *protocol.KnowledgeSourceChunk {
	return &protocol.KnowledgeSourceChunk{
		KnowledgeBaseID: chunk.KnowledgeBaseID, ChunkID: chunk.ChunkID,
		VersionID: chunk.VersionID, Revision: chunk.Revision,
		DocumentID: chunk.DocumentID, DocumentTitle: chunk.DocumentTitle, Text: chunk.Text,
	}
}
