package agent

import (
	"encoding/json"
	"testing"

	knowledgeport "myai/core/port/knowledge"
	"myai/core/remote/protocol"
)

func TestKnowledgeSourceRelayPayloadUsesMobileWireFields(t *testing.T) {
	const kbID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
	const chunkID = "11111111-1111-4111-8111-111111111111"
	message := protocol.Message{Payload: []byte(`{"kb_id":"` + kbID + `","chunk_id":"` + chunkID + `","version_id":"33333333-3333-4333-8333-333333333333","revision":2}`)}
	input, err := protocol.DecodePayload[protocol.KnowledgeSourceReadPayload](message)
	if err != nil || input.KnowledgeBaseID != kbID || input.ChunkID != chunkID || input.Revision != 2 {
		t.Fatalf("unexpected source read request: %+v / %v", input, err)
	}

	payload := knowledgeSourcePayload(knowledgeport.RemoteKnowledgeSource{
		Status: "current",
		Target: knowledgeport.RemoteKnowledgeChunk{
			RemoteKnowledgeCitation: knowledgeport.RemoteKnowledgeCitation{KnowledgeBaseID: kbID, ChunkID: chunkID, Revision: 2},
			DocumentID:              "22222222-2222-4222-8222-222222222222", DocumentTitle: "Policy", Text: "source text",
		},
	})
	encoded, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	var result map[string]any
	if err := json.Unmarshal(encoded, &result); err != nil {
		t.Fatal(err)
	}
	target, ok := result["target"].(map[string]any)
	if result["status"] != "current" || !ok || target["kb_id"] != kbID || target["chunk_id"] != chunkID || target["text"] != "source text" {
		t.Fatalf("unexpected mobile source payload: %s", encoded)
	}
}
