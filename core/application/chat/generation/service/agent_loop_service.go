package service

import (
	"context"
	"errors"
	"fmt"
	"strings"

	generationapi "myai/core/application/chat/generation/api"
	generationcommand "myai/core/application/chat/generation/command"
	generationport "myai/core/application/chat/generation/port"
	generationresult "myai/core/application/chat/generation/result"
	"myai/core/contextmgr"
	domaingeneration "myai/core/domain/generation"
	domainmessage "myai/core/domain/message"
	"myai/core/port/files"
	modelport "myai/core/port/model"
	sessionport "myai/core/port/session"
	"myai/core/session"
	toolruntime "myai/core/tool/runtimecontext"
)

const DefaultMaxToolRounds = 32
const DefaultMaxKnowledgeSearchCalls = 2
const DefaultMaxMemorySearchCalls = 1
const maxStopHookContinuations = 3

// MailboxDeliveryPhase describes when queued inter-agent messages may enter
// the model context. Keeping this as an explicit phase prevents a boolean
// from hiding the difference between queue-only delivery and turn steering.
type MailboxDeliveryPhase string

const (
	// MailboxDeferred means the current model turn keeps its context unchanged.
	MailboxDeferred MailboxDeliveryPhase = "deferred"
	// MailboxAcceptCurrentTurn means a steer message may be consumed before the
	// next model sample in the active turn.
	MailboxAcceptCurrentTurn MailboxDeliveryPhase = "accept_current_turn"
	// MailboxNextTurn means the current answer reached a boundary and queued
	// messages may be consumed by the next model sample.
	MailboxNextTurn MailboxDeliveryPhase = "next_turn"
)

func (phase MailboxDeliveryPhase) shouldDrain() bool {
	return phase == MailboxAcceptCurrentTurn || phase == MailboxNextTurn
}

type AgentLoopService struct {
	// AgentLoopService 实现“模型 -> 工具 -> 模型”的循环，直到模型不再请求工具。
	Sessions            sessionport.TranscriptStore
	Contexts            generationport.ContextProvider
	Tools               generationport.ToolCatalog
	ToolExecutor        generationport.ToolExecutor
	ToolRecords         generationport.ToolExecutionRecordSink
	Compactor           generationport.AutoCompactor
	TurnHooks           generationport.TurnLifecycleHooks
	PendingInput        generationport.PendingTurnInput
	AssetFiles          files.Service
	LookupSessionAsset  files.SessionAssetLookup
	OnPendingInputError func(error)
	// 1. 持久化运行期间追加的上下文、mailbox 与中间回答，保持恢复后的消息顺序。
	OnMessagesAppended func(current *session.Session, messages []domainmessage.Message)
	// OnMessagesAccepted takes precedence over the legacy notification callback.
	// A rejection ends the turn before another model sample or tool round.
	OnMessagesAccepted      func(context.Context, *session.Session, []domainmessage.Message) error
	MaxToolRounds           int
	MaxKnowledgeSearchCalls int
	MaxMemorySearchCalls    int
	OnCompactError          func(error)
	OnHookError             func(error)
}

var _ generationapi.AgentRunner = AgentLoopService{}

func (s AgentLoopService) Run(ctx context.Context, command generationcommand.Run) (response modelport.ChatResult, runErr error) {
	// 1. 先确认本轮生成具备模型、会话和上下文能力，再进入 mailbox/工具循环。
	if command.Model == nil {
		return modelport.ChatResult{}, errors.New("model is nil")
	}
	if command.Session == nil {
		return modelport.ChatResult{}, errors.New("session is nil")
	}
	if s.Contexts == nil {
		return modelport.ChatResult{}, errors.New("context provider is nil")
	}
	// Each run owns its snapshot; mutable state remains behind the store lock.
	if s.Sessions != nil {
		command.Session = session.Clone(command.Session)
	}
	if err := s.refreshSession(command.Session); err != nil {
		return modelport.ChatResult{}, err
	}
	var releaseToolTurn func()
	if guard, ok := s.Tools.(generationport.TurnGuard); ok {
		//检测工具注册表
		ctx, s.Tools, releaseToolTurn = guard.BeginTurn(ctx)
		defer releaseToolTurn()
	}

	//子agent的消息处理队列
	var consumedPending []domaingeneration.PendingTurnInputItem
	defer func() {
		// 2. 生成失败则释放已领取消息，生成成功才确认消息已经被本轮消费。
		if len(consumedPending) == 0 || command.Session == nil {
			return
		}
		if runErr != nil {
			s.releasePendingInput(command.Session.ID, consumedPending)
			return
		}
		s.acknowledgePendingInput(command.Session.ID, consumedPending)
	}()

	totalUsage := modelport.TokenUsage{}
	maxToolRounds := s.maxToolRounds(command.Session)
	runCtx := toolruntime.WithKnowledgeSearchBudget(ctx, toolruntime.NewKnowledgeSearchBudget(s.maxKnowledgeSearchCalls()))
	runCtx = toolruntime.WithMemorySearchBudget(runCtx, toolruntime.NewMemorySearchBudget(s.maxMemorySearchCalls()))
	runCtx = toolruntime.WithWorkspaceInspectionTracker(runCtx, toolruntime.NewWorkspaceInspectionTracker(command.Session.WorkspaceRoot))
	runCtx = toolruntime.WithAskUserBudget(runCtx, toolruntime.NewAskUserBudget())
	reasoningParts := make([]string, 0, maxToolRounds)
	stopContinuations := 0
	overflowRetried := false
	var images turnImages
	for index := len(command.Session.Messages) - 1; index >= 0; index-- {
		message := command.Session.Messages[index]
		if message.Role == domainmessage.RoleUser && !contextmgr.IsDynamicContext(message) && message.SyntheticReason != domainmessage.SyntheticReasonHookContext {
			images.resumingSyntheticInput = message.IsSynthetic()
			break
		}
	}
	// Wait-only rounds have a separate bounded budget. Time spent waiting does
	// not consume the budget intended for workspace/tool work.
	waitRounds := 0
	const maxWaitRounds = 32
	// Queue-only inter-agent messages are delivered at an answer boundary. This
	// mirrors Codex mailbox semantics: tool execution keeps its current context
	// stable, while the next model turn sees the completed mailbox batch.
	mailboxPhase := MailboxDeferred
	for round := 0; round < maxToolRounds; round++ {
		if err := s.refreshSession(command.Session); err != nil {
			return modelport.ChatResult{}, err
		}
		if err := runCtx.Err(); err != nil {
			return modelport.ChatResult{}, err
		}
		if mailboxPhase.shouldDrain() {
			// 3. 只有显式 phase 允许时才领取 mailbox，避免工具执行中途改变上下文。
			pending, drainErr := s.drainPendingInput(runCtx, command.Session)
			consumedPending = append(consumedPending, pending...)
			// 3.1 一批消息进入当前上下文后回到 deferred，下一次迁移必须由新的事件触发。
			mailboxPhase = MailboxDeferred
			if drainErr != nil {
				return modelport.ChatResult{}, drainErr
			}
		}
		tools := s.toolsForSession(command.Session, command.ForceChatMode)
		if command.Stream.OnUserQuestion == nil {
			tools = filterInteractiveTools(tools)
		}
		result, snapshot, err := s.generateSample(runCtx, &command, tools, &images, &overflowRetried)
		if err != nil {
			return modelport.ChatResult{}, err
		}
		// 4. 模型无工具调用时形成回答边界；有工具调用时继续当前 turn。
		totalUsage = totalUsage.Add(result.Usage.AsSample())
		reasoningParts = appendReasoningPart(reasoningParts, result.Reasoning)
		if len(result.ToolCalls) == 0 {
			continued, hookErr := s.continueAfterStopHook(runCtx, command, result, &stopContinuations)
			if hookErr != nil {
				return modelport.ChatResult{}, hookErr
			}
			if continued {
				continue
			}
			if s.hasPendingInput(command.Session) {
				// 5.1 回答边界也属于历史，必须先保留回答，再领取下一批输入。
				if err := s.appendMessages(runCtx, command.Session, sampleMessage(result, nil)); err != nil {
					return modelport.ChatResult{}, err
				}
				// 5. 回答边界后迁移到 next_turn，下一轮再把 queue 消息加入上下文。
				// The current answer is complete; consume queued mailbox messages
				// only on the following model round.
				mailboxPhase = MailboxNextTurn
				continue
			}
			// 没有工具调用表示模型已经给出最终回答，汇总所有轮次的 usage 和 reasoning 后结束。
			return finalizeResult(result, totalUsage, reasoningParts), nil
		}

		budget, budgetErr := requestBudget(command, tools)
		if budgetErr != nil {
			return modelport.ChatResult{}, budgetErr
		}
		assistantMessage := domainmessage.Assistant(result.Content, result.Reasoning, result.ToolCalls)
		toolResult, err := s.executeTools(runCtx, generationcommand.ToolExecution{
			Session: session.Clone(command.Session), ModelID: command.EffectiveModelID,
			Calls: result.ToolCalls, Stream: command.Stream, RequestID: command.RequestID,
			ForceChatMode: command.ForceChatMode, RequestBudget: &budget,
			PromptMessages: domainmessage.CloneAll(snapshot.Messages), AssistantMessage: &assistantMessage,
		})
		// 工具调用与结果都进入会话，下一轮模型才能基于真实执行结果继续推理。
		// Calls 来自执行层，Hook 改写参数后的值与真实调用、持久化记录完全一致。
		calls := toolResult.Calls
		// 兼容外部 ToolExecutor：旧实现未提供 Calls 时仍保留模型调用消息；正式执行器返回非 nil 的实际调用列表。
		if calls == nil {
			calls = result.ToolCalls
		}
		messages := make([]domainmessage.Message, 0, 1+len(toolResult.Messages))
		if len(calls) > 0 || result.Content != "" || result.Reasoning != "" {
			messages = append(messages, sampleMessage(result, calls))
		}
		messages = append(messages, toolResult.Messages...)
		appended, appendErr := s.appendSessionMessages(command.Session, messages...)
		if appendErr != nil {
			return modelport.ChatResult{}, errors.Join(err, appendErr)
		}
		var persistErr error
		if s.ToolRecords != nil {
			persistErr = s.acceptToolExecution(runCtx, generationcommand.ToolExecutionRecord{
				SessionID: command.Session.ID, Messages: appended,
				Entries: toolResult.Entries, Assets: toolResult.Assets,
			})
		} else {
			persistErr = s.persistMessages(runCtx, command.Session, appended)
		}
		if err != nil || persistErr != nil {
			if persistErr != nil {
				discardRequestMetadata(s.Sessions, command.Session, appended)
			}
			// The executed evidence already lives in memory. Stop before another
			// sample instead of retrying a tool after a rejected durable write.
			return modelport.ChatResult{}, errors.Join(err, persistErr)
		}
		images.acceptReads(toolResult.ImageReads(), appended)
		if hook := generationcommand.AfterToolRoundFrom(runCtx); hook != nil {
			if hookErr := hook(runCtx, command.Session); hookErr != nil {
				return modelport.ChatResult{}, hookErr
			}
		}
		// 6. steer_current_turn 可以打断当前工具链；普通 queue 消息继续等待回答边界。
		waitOnly := len(calls) > 0
		waited := false
		for _, call := range calls {
			waited = waited || call.Name == "wait_agent"
			waitOnly = waitOnly && call.Name == "wait_agent"
		}
		if waitOnly {
			waitRounds++
			if waitRounds >= maxWaitRounds {
				return modelport.ChatResult{}, errors.New("subagent wait limit reached; child tasks may still be running")
			}
			round--
		}
		if waited || s.hasImmediatePendingInput(command.Session) {
			// 6. steer 消息迁移到 accept_current_turn，允许下一次采样读取它。
			mailboxPhase = MailboxAcceptCurrentTurn
		}
	}

	pending, drainErr := s.drainPendingInput(runCtx, command.Session)
	consumedPending = append(consumedPending, pending...)
	if drainErr != nil {
		return modelport.ChatResult{}, drainErr
	}
	// A tool-free final sample uses the same recovery limit as prior samples.
	result, _, err := s.generateSample(runCtx, &command, nil, &images, &overflowRetried)
	if err != nil {
		return modelport.ChatResult{}, err
	}
	totalUsage = totalUsage.Add(result.Usage.AsSample())
	reasoningParts = appendReasoningPart(reasoningParts, result.Reasoning)
	return finalizeResult(result, totalUsage, reasoningParts), nil
}

func filterInteractiveTools(tools []modelport.Tool) []modelport.Tool {
	filtered := make([]modelport.Tool, 0, len(tools))
	for _, candidate := range tools {
		if candidate.Function != nil && candidate.Function.Name == "ask_user" {
			continue
		}
		filtered = append(filtered, candidate)
	}
	return filtered
}

func (s AgentLoopService) maxToolRounds(current *session.Session) int {
	if current != nil && current.MaxToolRounds > 0 {
		return current.MaxToolRounds
	}
	if s.MaxToolRounds > 0 {
		return s.MaxToolRounds
	}
	return DefaultMaxToolRounds
}

func (s AgentLoopService) maxKnowledgeSearchCalls() int {
	if s.MaxKnowledgeSearchCalls > 0 {
		return s.MaxKnowledgeSearchCalls
	}
	return DefaultMaxKnowledgeSearchCalls
}

func (s AgentLoopService) maxMemorySearchCalls() int {
	if s.MaxMemorySearchCalls > 0 {
		return s.MaxMemorySearchCalls
	}
	return DefaultMaxMemorySearchCalls
}

func (s AgentLoopService) toolsForSession(current *session.Session, forceChatMode bool) []modelport.Tool {
	if s.Tools == nil {
		return nil
	}
	return s.Tools.ToolsForSession(current, forceChatMode)
}

func (s AgentLoopService) drainPendingInput(ctx context.Context, current *session.Session) ([]domaingeneration.PendingTurnInputItem, error) {
	if s.PendingInput == nil || current == nil || strings.TrimSpace(current.ID) == "" {
		return nil, nil
	}
	items := make([]domaingeneration.PendingTurnInputItem, 0)
	appended := make([]domainmessage.Message, 0)
	var conflictErr error
	if identified, ok := s.PendingInput.(generationport.IdentifiedPendingTurnInput); ok {
		if active, supportsActiveTurn := s.PendingInput.(generationport.ActiveTurnPendingInput); supportsActiveTurn {
			items = active.DrainActiveTurn(current.ID)
		} else {
			items = identified.DrainIdentified(current.ID)
		}
		for _, item := range items {
			if item.ID != "" {
				// 1. 先用 SourceID 检查消息是否已经持久化，避免重试重复追加。
				alreadyApplied := false
				for _, existing := range current.Messages {
					if existing.SourceID != item.ID {
						continue
					}
					alreadyApplied = true
					if existing.Text() != item.Content && s.OnPendingInputError != nil {
						s.OnPendingInputError(fmt.Errorf("pending message id %q conflicts with session history", item.ID))
					}
					if existing.Text() != item.Content && conflictErr == nil {
						conflictErr = fmt.Errorf("pending message id %q conflicts with session history", item.ID)
					}
					break
				}
				if alreadyApplied {
					// 1.1 相同来源已经进入会话，重试只需要确认消息，不再追加副本。
					continue
				}
			}
			// 2. pending 消息可能来自子代理，追加时必须保留事件来源，不能降级为匿名文本。
			message := domainmessage.SyntheticUserText(domainmessage.SyntheticReasonSubagentResult, item.Content)
			// 2.1 追加时保留来源字段，后续才能继续进行幂等确认和冲突排查。
			message.SourceID = item.ID
			message.SourceKind = item.SourceKind
			message.SourceTaskID = item.SourceTaskID
			appended = append(appended, message)
		}
		if appendErr := s.appendMessages(ctx, current, appended...); appendErr != nil {
			return items, errors.Join(conflictErr, appendErr)
		}
		return items, conflictErr
	}
	for _, content := range s.PendingInput.Drain(current.ID) {
		appended = append(appended, domainmessage.Text(domainmessage.RoleUser, content))
		items = append(items, domaingeneration.PendingTurnInputItem{Content: content})
	}
	return items, s.appendMessages(ctx, current, appended...)
}

func (s AgentLoopService) acknowledgePendingInput(sessionID string, items []domaingeneration.PendingTurnInputItem) {
	identified, ok := s.PendingInput.(generationport.IdentifiedPendingTurnInput)
	if !ok {
		return
	}
	for _, item := range items {
		if item.ID == "" {
			continue
		}
		if err := identified.Acknowledge(item.ID); err != nil {
			s.releasePendingInput(sessionID, []domaingeneration.PendingTurnInputItem{item})
			if s.OnPendingInputError != nil {
				s.OnPendingInputError(err)
			}
		}
	}
}

func (s AgentLoopService) releasePendingInput(sessionID string, items []domaingeneration.PendingTurnInputItem) {
	if len(items) == 0 || s.PendingInput == nil {
		return
	}
	if releaser, ok := s.PendingInput.(generationport.PendingInputReleaser); ok {
		if err := releaser.RequeueIdentified(sessionID, items); err != nil && s.OnPendingInputError != nil {
			s.OnPendingInputError(err)
		}
		return
	}
	for _, item := range items {
		if err := s.PendingInput.Enqueue(sessionID, item.Content); err != nil && s.OnPendingInputError != nil {
			s.OnPendingInputError(err)
		}
	}
}

func (s AgentLoopService) hasPendingInput(current *session.Session) bool {
	if s.PendingInput == nil || current == nil {
		return false
	}
	if active, ok := s.PendingInput.(generationport.ActiveTurnPendingInput); ok {
		return active.HasActiveTurnPending(current.ID)
	}
	return s.PendingInput.HasPending(current.ID)
}

func (s AgentLoopService) hasImmediatePendingInput(current *session.Session) bool {
	if s.PendingInput == nil || current == nil {
		return false
	}
	if immediate, ok := s.PendingInput.(generationport.ImmediatePendingTurnInput); ok {
		return immediate.HasImmediatePending(current.ID)
	}
	// Legacy queues have no delivery mode metadata and historically represented
	// all pending input as a steer of the active turn.
	return s.PendingInput.HasPending(current.ID)
}

func (s AgentLoopService) compactIfNeeded(ctx context.Context, command generationcommand.Run, reservedTokens int) error {
	if s.Compactor == nil || command.Session == nil || command.Model == nil {
		return nil
	}
	var err error
	if budgeted, ok := s.Compactor.(generationport.BudgetedAutoCompactor); ok {
		_, err = budgeted.CompactIfNeededWithBudget(ctx, command.Session, command.Model, reservedTokens)
	} else {
		_, err = s.Compactor.CompactIfNeeded(ctx, command.Session, command.Model)
	}
	if err == nil {
		return nil
	}
	if s.OnCompactError != nil {
		s.OnCompactError(err)
	}
	return err
}

func (s AgentLoopService) continueAfterStopHook(ctx context.Context, command generationcommand.Run, result modelport.ChatResult, stopContinuations *int) (bool, error) {
	if command.Internal || s.TurnHooks == nil || command.Session == nil || stopContinuations == nil || *stopContinuations >= maxStopHookContinuations {
		return false, nil
	}
	outcome, err := s.TurnHooks.Handle(ctx, generationcommand.TurnHook{
		Kind:          generationcommand.TurnHookStop,
		SessionID:     command.Session.ID,
		LastAssistant: result.Content,
	})
	if err != nil {
		// A notification hook must not discard a completed model answer.
		if s.OnHookError != nil {
			s.OnHookError(err)
		}
		return false, nil
	}
	if strings.TrimSpace(outcome.Continuation) == "" {
		return false, nil
	}
	message := domainmessage.HookContext(outcome.Continuation)
	if !message.IsSynthetic() {
		return false, nil
	}
	// 1. Hook 要求继续时，先记录已完成回答，再追加 Hook 的补充输入。
	if err := s.appendMessages(ctx, command.Session, sampleMessage(result, nil), message); err != nil {
		return false, err
	}
	*stopContinuations++
	return true, nil
}

func (s AgentLoopService) executeTools(ctx context.Context, command generationcommand.ToolExecution) (generationresult.ToolExecution, error) {
	if s.ToolExecutor == nil {
		return generationresult.ToolExecution{}, errors.New("tool executor is nil")
	}
	return s.ToolExecutor.Execute(ctx, command)
}

func (s AgentLoopService) acceptToolExecution(ctx context.Context, command generationcommand.ToolExecutionRecord) error {
	if s.ToolRecords == nil {
		return nil
	}
	if durable, ok := s.ToolRecords.(generationport.DurableToolExecutionRecordSink); ok {
		if err := durable.AcceptToolExecution(ctx, command); err != nil {
			return fmt.Errorf("accept executed tool records: %w", err)
		}
	} else {
		s.ToolRecords.RecordToolExecution(ctx, command)
	}
	return nil
}

func (s AgentLoopService) recordToolExecution(ctx context.Context, result generationresult.ToolExecution) error {
	if len(result.Entries) == 0 && len(result.Assets) == 0 {
		return nil
	}
	return s.acceptToolExecution(ctx, generationcommand.ToolExecutionRecord{Entries: result.Entries, Assets: result.Assets})
}

func (s AgentLoopService) RecordToolExecution(ctx context.Context, result generationresult.ToolExecution) error {
	return s.recordToolExecution(ctx, result)
}

func sampleMessage(result modelport.ChatResult, calls []domainmessage.ToolCall) domainmessage.Message {
	message := domainmessage.Assistant(result.Content, result.Reasoning, calls)
	if result.Message != nil {
		message.ImageReceipts = result.Message.ImageReceipts
		message.RequestContext = result.Message.RequestContext
	}
	return message
}

func finalizeResult(result modelport.ChatResult, usage modelport.TokenUsage, reasoningParts []string) modelport.ChatResult {
	// 1. 汇总供界面展示；协议回放保留最后一次采样的原始内容，避免重复推理。
	message := sampleMessage(result, result.ToolCalls)
	result.Message = &message
	result.Usage = usage
	result.Reasoning = strings.Join(reasoningParts, "\n")
	return result
}

func appendReasoningPart(parts []string, reasoning string) []string {
	reasoning = strings.TrimSpace(reasoning)
	if reasoning == "" {
		return parts
	}
	return append(parts, reasoning)
}
