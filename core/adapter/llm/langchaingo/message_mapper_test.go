package langchaingo

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"testing"

	"github.com/tmc/langchaingo/llms"

	domainmessage "myai/core/domain/message"
	modelport "myai/core/port/model"
)

func TestMessageMapperPreservesToolParts(t *testing.T) {
	messages := []domainmessage.Message{
		domainmessage.Text(domainmessage.RoleSystem, "system"),
		domainmessage.Text(domainmessage.RoleUser, "user"),
		domainmessage.ToolCallMessage([]domainmessage.ToolCall{
			{ID: "call-1", Type: "function", Name: "read_file", Arguments: `{"path":"a.go"}`},
		}),
		domainmessage.ToolResultMessage(domainmessage.ToolResult{
			ToolCallID: "call-1",
			Name:       "read_file",
			Content:    "package main",
		}),
	}

	mapped := ToLLMS(messages)
	if len(mapped) != len(messages) {
		t.Fatalf("expected %d messages, got %d", len(messages), len(mapped))
	}
	if mapped[0].Role != llms.ChatMessageTypeSystem {
		t.Fatalf("unexpected system role: %s", mapped[0].Role)
	}
	if text, ok := mapped[0].Parts[0].(llms.TextContent); !ok || text.Text != "system" {
		t.Fatalf("unexpected system content: %#v", mapped[0].Parts)
	}
	call, ok := mapped[2].Parts[0].(llms.ToolCall)
	if !ok {
		t.Fatal("expected tool call")
	}
	if call.ID != "call-1" || call.FunctionCall == nil || call.FunctionCall.Name != "read_file" || call.FunctionCall.Arguments != `{"path":"a.go"}` {
		t.Fatalf("unexpected tool call: %#v", call)
	}
	result, ok := mapped[3].Parts[0].(llms.ToolCallResponse)
	if !ok {
		t.Fatal("expected tool result")
	}
	var output map[string]any
	if err := json.Unmarshal([]byte(result.Content), &output); err != nil {
		t.Fatalf("tool result is not structured JSON: %v", err)
	}
	if result.ToolCallID != "call-1" || result.Name != "read_file" || output["content"] != "package main" || output["status"] != "success" {
		t.Fatalf("unexpected tool result: %#v", result)
	}
}

func TestMessageMapperUsesBinaryImageFormat(t *testing.T) {
	var encoded bytes.Buffer
	if err := png.Encode(&encoded, image.NewRGBA(image.Rect(0, 0, 1, 1))); err != nil {
		t.Fatal(err)
	}
	request := modelport.GenerateRequest{
		Messages: []domainmessage.Message{domainmessage.Text(domainmessage.RoleUser, "look")},
		Images:   []modelport.InputImage{modelport.NewInputImage("image/png", encoded.Bytes())},
	}
	request.Images[0].MessageIndex = 0
	mapped, err := ToLLMRequestWithImageFormat(request, ImageInputFormatBinary)
	if err != nil {
		t.Fatal(err)
	}
	if len(mapped) != 1 || len(mapped[0].Parts) != 2 {
		t.Fatalf("unexpected mapped message: %#v", mapped)
	}
	image, ok := mapped[0].Parts[1].(llms.BinaryContent)
	if !ok || image.MIMEType != "image/png" || !bytes.Equal(image.Data, encoded.Bytes()) {
		t.Fatalf("unexpected binary image: %#v", mapped[0].Parts[1])
	}
}

func TestMessageMapperAllowsTenImagesAndNoByteBudget(t *testing.T) {
	request := modelport.GenerateRequest{Messages: []domainmessage.Message{domainmessage.Text(domainmessage.RoleUser, "look")}}
	var total int
	for index := 0; index < modelport.MaxInputImages; index++ {
		size := 1<<20 + 1
		if index == 0 {
			size = 6 << 20
		}
		data := make([]byte, size)
		copy(data, []byte{0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 'J', 'F', 'I', 'F', 0x00, 0x01})
		request.Images = append(request.Images, modelport.NewInputImage("image/jpeg", data))
		request.Images[index].MessageIndex = 0
		total += size
	}
	if total <= 12<<20 {
		t.Fatal("fixture must exceed the former aggregate byte budget")
	}
	mapped, err := ToLLMRequestWithImageFormat(request, ImageInputFormatBinary)
	if err != nil {
		t.Fatalf("map image request: %v", err)
	}
	if len(mapped[0].Parts) != modelport.MaxInputImages+1 {
		t.Fatalf("mapped %d content parts, want text plus %d images", len(mapped[0].Parts), modelport.MaxInputImages)
	}
}
