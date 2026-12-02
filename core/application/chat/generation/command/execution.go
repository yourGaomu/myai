package command

import (
	"time"

	"myai/core/contextmgr"
	domainmessage "myai/core/domain/message"
	domaintool "myai/core/domain/tool"
	modelport "myai/core/port/model"
	"myai/core/session"
)

type PersistUserMessage struct {
	SessionID          string
	Model              string
	Title              string
	Input              string
	RuntimeInstruction string
	RAGContext         string
	SyntheticReason    domainmessage.SyntheticReason
	AppendedMessages   []domainmessage.Message
	SessionSnapshot    *session.Session
	CreatedAt          time.Time
}

type ToolExecution struct {
	Session          *session.Session
	ModelID          string
	Calls            []domainmessage.ToolCall
	Stream           modelport.ChatStreamHandler
	RequestID        string
	ForceChatMode    bool
	RequestBudget    *contextmgr.RequestBudget
	PromptMessages   []domainmessage.Message
	AssistantMessage *domainmessage.Message
}

type ToolExecutionRecord struct {
	// 1. Messages 是实际进入会话的完整消息；Entries 保留执行审计信息。
	SessionID string
	Messages  []domainmessage.Message
	Entries   []domaintool.ExecutionEntry
	Assets    []domaintool.SharedAsset
}
