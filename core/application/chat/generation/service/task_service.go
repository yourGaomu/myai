package service

import (
	"context"
	"errors"
	"fmt"
	"strings"

	agentrunapi "myai/core/application/agentrun/api"
	agentruncommand "myai/core/application/agentrun/command"
	agentrunruntime "myai/core/application/agentrun/runtime"
	generationapi "myai/core/application/chat/generation/api"
	generationcommand "myai/core/application/chat/generation/command"
	generationport "myai/core/application/chat/generation/port"
	generationresult "myai/core/application/chat/generation/result"
	domainagentrun "myai/core/domain/agentrun"
	domainmessage "myai/core/domain/message"
	modelroute "myai/core/domain/modelroute"
	agentplan "myai/core/plan"
	modelport "myai/core/port/model"
	sessionport "myai/core/port/session"
	"myai/core/session"
)

type TaskService struct {
	// TaskService creates the request-scoped checkpoint and Agent run before delegating generation.
	Sessions           sessionport.TranscriptStore
	OnMessagesAppended func(*session.Session, []domainmessage.Message)
	OnMessagesAccepted func(context.Context, *session.Session, []domainmessage.Message) error
	RequestIDs         generationport.RequestIDGenerator
	Recorders          generationport.TaskRecorderFactory
	Generator          generationapi.Generator
	Runs               agentrunapi.CommandService
	TurnHooks          generationport.TurnLifecycleHooks
	OnSaveError        func(error)
	OnCloseError       func(error)
	OnRunError         func(error)
}

var _ generationapi.TaskService = TaskService{}

func (s TaskService) Generate(ctx context.Context, command generationcommand.GenerationTask) (response generationresult.GenerationResponse, resultErr error) {
	if command.Session == nil {
		return generationresult.GenerationResponse{}, errors.New("session is nil")
	}
	if s.RequestIDs == nil {
		return generationresult.GenerationResponse{}, errors.New("request id generator is nil")
	}
	if s.Generator == nil {
		return generationresult.GenerationResponse{}, errors.New("generation handler is nil")
	}
	//标识本次生成请求或历史任务
	requestID := s.RequestIDs.NewRequestID()
	//标识 Agent Run，用于运行事件、状态和父子运行关系
	runID := agentrunruntime.RunID(ctx)
	var started domainagentrun.Run
	//如果当前上下文没有已有 Run，
	//并且系统配置了 Run 服务，
	//就创建一个新的 Run。
	if runID == "" && s.Runs != nil {
		metadata := agentrunruntime.MetadataFrom(ctx)
		run, err := s.Runs.Start(ctx, agentruncommand.Start{
			RequestID:   command.Stream.CorrelationID,
			SessionID:   command.Session.ID,
			ParentRunID: metadata.ParentRunID,
			PlanID:      metadata.PlanID,
			StepID:      metadata.StepID,
			TaskID:      metadata.TaskID,
			Kind:        runKind(command.Reason, command.Session, command.ForceChatMode),
			Title:       runTitle(command.Title, command.Reason),
			Reason:      command.Reason,
		})
		if err != nil {
			s.reportRunError(err)
		} else {
			runID = run.ID
			started = run
			ctx = agentrunruntime.WithRunID(ctx, runID)
			metadata := agentrunruntime.MetadataFrom(ctx)
			metadata.RunID = runID
			ctx = agentrunruntime.WithMetadata(ctx, metadata)
		}
	}
	//自己创建的 Run，自己负责 Finish
	//别人传进来的 Run，只使用，不负责结束
	if started.ID != "" {
		defer func() {
			status := domainagentrun.StatusSucceeded
			errorMessage := ""
			if resultErr != nil {
				errorMessage = resultErr.Error()
				status = domainagentrun.StatusFailed
				if errors.Is(resultErr, context.Canceled) || errors.Is(ctx.Err(), context.Canceled) {
					status = domainagentrun.StatusPaused
				}
			}
			finished, committed, err := s.Runs.FinishOnce(context.WithoutCancel(ctx), agentruncommand.Finish{
				RunID: runID, Status: status, ErrorMessage: errorMessage,
			})
			if err != nil {
				s.reportRunError(err)
				return
			}
			if committed && command.Stream.OnRunCompleted != nil {
				command.Stream.OnRunCompleted(finished)
			}
		}()
	}
	// Execute before the finish defer, including panics from stream callbacks.
	defer func() {
		if failure := recover(); failure != nil {
			resultErr = fmt.Errorf("generation panic: %v", failure)
			response.RunID = runID
		}
	}()
	if started.ID != "" && command.Stream.OnRunStarted != nil {
		command.Stream.OnRunStarted(started)
	}

	stream := command.Stream
	if runID != "" && s.Runs != nil {
		runStream := newRunStreamRecorder(ctx, runID, s.Runs, command.Stream, s.reportRunError)
		defer runStream.Close()
		stream = runStream.Handler()
	}

	recorder := s.newRecorder(generationcommand.TaskRecord{
		Title: command.Title, Reason: command.Reason, SessionID: command.Session.ID, RequestID: requestID,
	})
	if recorder != nil {
		defer s.closeRecorder(recorder)
		defer s.saveRecorder(recorder)
		ctx = recorder.Attach(ctx)
	}
	if resultErr = s.applyTurnStartHooks(ctx, command); resultErr != nil {
		return generationresult.GenerationResponse{RunID: runID}, resultErr
	}
	response, resultErr = s.Generator.Generate(ctx, generationcommand.AssistantGeneration{
		Session: command.Session, LatestInput: command.LatestInput, RequestID: requestID,
		Stream: stream, CapturePlan: command.CapturePlan, ForceChatMode: command.ForceChatMode, Internal: command.Internal,
		RouteRole:          routeRoleForTask(command.Reason, command.Session, command.ForceChatMode),
		RouteIntentAllowed: command.RouteIntentAllowed,
	})
	response.RunID = runID
	if resultErr == nil || response.Result.Content != "" {
		// Persist the final answer for disconnected consumers. Reasoning-only
		// replies also get an answer marker when there is a committed row.
		if runID != "" && s.Runs != nil && (response.Result.Content != "" || response.MessageID != "") {
			content, truncated := boundedText(response.Result.Content, maxReasoningEventBytes)
			event, err := s.Runs.Append(context.WithoutCancel(ctx), agentruncommand.Append{
				RunID: runID, Type: domainagentrun.EventTypeAnswer, Title: "Assistant answer",
				Content: content, MessageID: response.MessageID, Truncated: truncated,
			})
			if err != nil {
				s.reportRunError(err)
			} else if command.Stream.OnRunEvent != nil {
				command.Stream.OnRunEvent(event)
			}
		}
		s.recordCapturedPlan(context.WithoutCancel(ctx), runID, response.Plan, command.Reason, command.Stream)
	}
	return response, resultErr
}

func routeRoleForTask(reason string, current *session.Session, forceChatMode bool) modelroute.Role {
	switch strings.TrimSpace(reason) {
	case "autonomous planning", "autonomous planning for execution", "recover plan":
		return modelroute.RolePlanner
	case "execute plan step":
		return modelroute.RoleExecutor
	default:
		if !forceChatMode && current != nil && session.NormalizeAgentMode(current.AgentMode) == session.AgentModePlan {
			return modelroute.RolePlanner
		}
		return ""
	}
}

func runKind(reason string, current *session.Session, forceChatMode bool) domainagentrun.Kind {
	switch strings.TrimSpace(reason) {
	case "regenerate response":
		return domainagentrun.KindRegenerate
	case "execute plan step":
		return domainagentrun.KindPlan
	case "autonomous planning", "autonomous planning for execution":
		return domainagentrun.KindPlan
	case "resume parent session from background subagent":
		return domainagentrun.KindChat
	case "user request":
		if !forceChatMode && current != nil && session.NormalizeAgentMode(current.AgentMode) == session.AgentModePlan {
			return domainagentrun.KindPlan
		}
		return domainagentrun.KindChat
	default:
		return domainagentrun.KindInternal
	}
}

func (s TaskService) recordCapturedPlan(ctx context.Context, runID string, currentPlan *agentplan.Plan, reason string, stream modelport.ChatStreamHandler) {
	if currentPlan == nil {
		return
	}
	if stream.OnPlanUpdate != nil {
		stream.OnPlanUpdate(agentplan.Clone(currentPlan))
	}
	if strings.TrimSpace(runID) == "" || s.Runs == nil {
		return
	}
	currentStep := 0
	title := "Plan ready for review"
	if strings.TrimSpace(reason) == "autonomous planning for execution" {
		title = "Plan ready for execution"
	}
	if currentPlan.Status == agentplan.StatusDone {
		currentStep = len(currentPlan.Steps)
		title = "Plan completed"
	}
	event, err := s.Runs.Append(ctx, agentruncommand.Append{
		RunID: runID, Type: domainagentrun.EventTypePlanUpdate, Title: title,
		Content: currentPlan.Goal, Status: currentPlan.Status,
		CurrentStep: currentStep, TotalSteps: len(currentPlan.Steps),
	})
	if err != nil {
		s.reportRunError(err)
		return
	}
	if stream.OnRunEvent != nil {
		stream.OnRunEvent(event)
	}
}

func runTitle(title string, reason string) string {
	if title = strings.TrimSpace(title); title != "" {
		return title
	}
	if reason = strings.TrimSpace(reason); reason != "" {
		return reason
	}
	return "Agent run"
}

func (s TaskService) newRecorder(record generationcommand.TaskRecord) generationport.TaskRecorder {
	if s.Recorders == nil {
		return nil
	}
	return s.Recorders.NewTaskRecorder(record)
}

func (s TaskService) saveRecorder(recorder generationport.TaskRecorder) {
	if err := recorder.Save(context.Background()); err != nil && s.OnSaveError != nil {
		s.OnSaveError(err)
	}
}

func (s TaskService) closeRecorder(recorder generationport.TaskRecorder) {
	if err := recorder.Close(); err != nil && s.OnCloseError != nil {
		s.OnCloseError(err)
	}
}

func (s TaskService) reportRunError(err error) {
	if err != nil && s.OnRunError != nil {
		s.OnRunError(err)
	}
}

func (s TaskService) applyTurnStartHooks(ctx context.Context, command generationcommand.GenerationTask) error {
	if s.TurnHooks == nil || command.Session == nil || command.Internal {
		return nil
	}
	if isFirstAssistantTurn(command.Session) {
		if err := s.applyTurnHook(ctx, command, generationcommand.TurnHookSessionStart, "session_start"); err != nil {
			return err
		}
	}
	return s.applyTurnHook(ctx, command, generationcommand.TurnHookUserPromptSubmit, "user_prompt_submit")
}

func (s TaskService) applyTurnHook(ctx context.Context, command generationcommand.GenerationTask, kind generationcommand.TurnHookKind, name string) error {
	outcome, err := s.TurnHooks.Handle(ctx, generationcommand.TurnHook{
		Kind:      kind,
		SessionID: command.Session.ID,
		Prompt:    command.LatestInput,
	})
	if err != nil {
		return err
	}
	if outcome.Denied {
		message := strings.TrimSpace(outcome.Continuation)
		if message == "" {
			message = name + " denied the turn"
		}
		return fmt.Errorf("turn denied by %s hook: %s", name, message)
	}
	message := domainmessage.HookContext(outcome.Continuation)
	if !message.IsSynthetic() {
		return nil
	}
	var appended []domainmessage.Message
	if s.Sessions != nil {
		snapshot, messages, err := s.Sessions.AppendMessagesTo(command.Session.ID, message)
		if err != nil {
			return err
		}
		replaceRunSnapshot(command.Session, snapshot)
		appended = messages
	} else {
		start := len(command.Session.Messages)
		command.Session.AppendMessage(message)
		appended = domainmessage.CloneAll(command.Session.Messages[start:])
	}
	if len(appended) > 0 {
		if s.OnMessagesAccepted != nil {
			if err := s.OnMessagesAccepted(ctx, command.Session, domainmessage.CloneAll(appended)); err != nil {
				return fmt.Errorf("accept turn hook context: %w", err)
			}
		} else if s.OnMessagesAppended != nil {
			s.OnMessagesAppended(command.Session, appended)
		}
	}
	return nil
}

func isFirstAssistantTurn(current *session.Session) bool {
	if current == nil {
		return true
	}
	for _, message := range current.Messages {
		if message.Role == domainmessage.RoleAssistant {
			return false
		}
	}
	return true
}

func appendHookContext(current *session.Session, text string) {
	if current == nil {
		return
	}
	message := domainmessage.HookContext(text)
	if !message.IsSynthetic() {
		return
	}
	current.AppendMessage(message)
}
