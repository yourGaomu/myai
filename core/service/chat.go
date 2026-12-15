package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

	agentrunquery "myai/core/application/agentrun/query"
	agentrunresult "myai/core/application/agentrun/result"
	compactioncommand "myai/core/application/chat/compaction/command"
	compactionresult "myai/core/application/chat/compaction/result"
	generationcommand "myai/core/application/chat/generation/command"
	generationport "myai/core/application/chat/generation/port"
	plancommand "myai/core/application/chat/plan/command"
	planport "myai/core/application/chat/plan/port"
	chatretrievalcommand "myai/core/application/chat/retrieval/command"
	chatretrievalresult "myai/core/application/chat/retrieval/result"
	imageresult "myai/core/application/imagemodel/result"
	modelcommand "myai/core/application/model/command"
	bootstrapcommand "myai/core/application/session/bootstrap/command"
	bootstrapresult "myai/core/application/session/bootstrap/result"
	lifecyclecommand "myai/core/application/session/lifecycle/command"
	lifecycleresult "myai/core/application/session/lifecycle/result"
	loadcommand "myai/core/application/session/load/command"
	messagecommand "myai/core/application/session/message/command"
	querycommand "myai/core/application/session/query/command"
	sessionresult "myai/core/application/session/result"
	settingscommand "myai/core/application/session/settings/command"
	skillquery "myai/core/application/skill/query"
	"myai/core/contextmgr"
	compaction "myai/core/domain/compaction"
	domaingeneration "myai/core/domain/generation"
	generation "myai/core/domain/generation"
	domainimagemodel "myai/core/domain/imagemodel"
	domainmessage "myai/core/domain/message"
	domainmodelroute "myai/core/domain/modelroute"
	domainsubagent "myai/core/domain/subagent"
	"myai/core/llm"
	agentplan "myai/core/plan"
	filesport "myai/core/port/files"
	intentport "myai/core/port/intent"
	modelport "myai/core/port/model"
	"myai/core/session"
	"myai/core/skill"
)

type ChatService struct {
	// ChatService 是 CLI 与远程 Agent 共用的 Facade；业务实现由 dependencies 中的应用用例完成。
	dependencies          ChatDependencies
	operationInit         sync.Once
	operations            *sessionOperationCoordinator
	pendingWakeMu         sync.Mutex
	backgroundClosed      bool
	backgroundWorkers     sync.WaitGroup
	pendingWakes          map[string]*pendingWakeState
	continuationMu        sync.Mutex
	continuations         map[string]*continuationState
	backgroundEventsMu    sync.Mutex
	backgroundSubscribers map[chan BackgroundTurnEvent]struct{}
	backgroundPending     map[string]*backgroundInteraction
	generationMu          sync.Mutex
	lifecycleInit         sync.Once
	lifecycleOperations   *sessionOperationCoordinator
	generations           map[string]*sessionGeneration
	lifecycleBlocks       map[string]string
	fileUploadEpochs      map[string]uint64
	localAssetMu          sync.RWMutex
	localAssets           map[string]map[string]filesport.Asset
	userAcceptanceMu      sync.Mutex
	pendingUserAcceptance map[string]generationcommand.PersistUserMessage
	userAcceptanceSlots   map[string]bool
}

type sessionGeneration struct {
	cancel context.CancelFunc
	done   chan struct{}
}

const (
	sessionBlockClear      = "clear"
	sessionBlockDelete     = "delete"
	sessionBlockRestore    = "restore"
	maxUserAcceptanceSlots = 128
)

var ErrSessionPersistenceBlocked = errors.New("session persistence is blocked")

type pendingWakeState struct {
	// requested records an enqueue that happened while the worker was already
	// running, so the worker gets another chance before it exits.
	requested bool
	cancel    context.CancelFunc
}

var ErrNoPendingParentInput = errors.New("no pending parent input")

type ContextInfo = contextmgr.Info

type ContextState struct {
	Info       ContextInfo
	Summary    string
	Checkpoint *compaction.Checkpoint
}

type CompactInfo = compactionresult.CompactInfo

type ChatResponse struct {
	SessionID string
	RunID     string
	MessageID string
	Result    llm.ChatResult
	Context   ContextInfo
	Compact   CompactInfo
	Plan      *agentplan.Plan
	Retrieval chatretrievalresult.Context
}

type SessionPreferencesView struct {
	SessionOverrides generation.Settings
	ModelDefaults    generation.Settings
	Effective        generation.ResolvedSettings
	StyleInstruction string
	RAGSettings      session.RAGSettings
}

func (s *ChatService) FlushPersistence(ctx context.Context) error {
	if s == nil || s.dependencies.FlushPersistence == nil {
		return nil
	}
	return s.dependencies.FlushPersistence(ctx)
}

func (s *ChatService) Close(ctx context.Context) error {
	if s == nil {
		return nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	s.pendingWakeMu.Lock()
	s.backgroundClosed = true
	for _, state := range s.pendingWakes {
		if state.cancel != nil {
			state.cancel()
		}
	}
	s.pendingWakeMu.Unlock()
	done := make(chan struct{})
	go func() { s.backgroundWorkers.Wait(); close(done) }()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-done:
		return s.FlushPersistence(ctx)
	}
}

func NewChatService(dependencies ChatDependencies) *ChatService {
	return &ChatService{dependencies: dependencies}
}

func (s *ChatService) Bootstrap(ctx context.Context) error {
	// Replay accepted writes before the loader caches its first session snapshot.
	if err := s.FlushPersistence(ctx); err != nil {
		return fmt.Errorf("replay pending session writes: %w", err)
	}
	// 进程启动时优先恢复上次当前会话；没有可恢复会话时再创建新会话。
	result, err := s.dependencies.SessionBootstrap.Bootstrap(ctx, bootstrapcommand.Bootstrap{
		NewSessionTitle: "New chat",
	})
	if err != nil {
		return err
	}
	switch result.Action {
	case bootstrapresult.ActionLoaded:
		s.emitSessionChangedHook(ctx, result.Session.ID, "load")
	case bootstrapresult.ActionCreated:
		s.emitSessionChangedHook(ctx, result.Session.ID, "new")
	}
	return nil
}

func (s *ChatService) SendMessage(ctx context.Context, input string) (ChatResponse, error) {
	return s.SendMessageStream(ctx, input, llm.ChatStreamHandler{})
}

func (s *ChatService) SendMessageStream(ctx context.Context, input string, stream llm.ChatStreamHandler) (ChatResponse, error) {
	return s.SendMessageStreamForSession(ctx, s.CurrentSessionID(), input, stream)
}

func (s *ChatService) EnqueueTurnInput(sessionID, input string) error {
	if s == nil || s.dependencies.TurnInputQueue == nil {
		return errors.New("turn input queue is not configured")
	}
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		sessionID = s.CurrentSessionID()
	}
	return s.dependencies.TurnInputQueue.Enqueue(sessionID, input)
}

func (s *ChatService) EnqueueTurnInputMessage(sessionID, messageID, input string) error {
	if s == nil || s.dependencies.TurnInputQueue == nil {
		return errors.New("turn input queue is not configured")
	}
	if identified, ok := s.dependencies.TurnInputQueue.(generationport.IdentifiedPendingTurnInput); ok {
		return identified.EnqueueIdentified(sessionID, messageID, input)
	}
	return s.dependencies.TurnInputQueue.Enqueue(sessionID, input)
}

func (s *ChatService) EnqueueQueuedUserTurn(ctx context.Context, sessionID, requestID, input string) error {
	if s == nil || s.dependencies.TurnInputQueue == nil {
		return errors.New("turn input queue is not configured")
	}
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		sessionID = s.CurrentSessionID()
	}
	if sessionID == "" {
		return errors.New("session id is empty")
	}
	if err := s.resumeContinuations(ctx, sessionID); err != nil {
		return err
	}
	if nextTurn, ok := s.dependencies.TurnInputQueue.(generationport.ActiveTurnPendingInput); ok {
		if err := nextTurn.EnqueueNextTurn(sessionID, requestID, input); err != nil {
			return err
		}
	} else if err := s.EnqueueTurnInputMessage(sessionID, requestID, input); err != nil {
		return err
	}
	s.schedulePendingTurn(sessionID)
	return nil
}

func (s *ChatService) EnqueueTurnInputAgentMessage(sessionID string, message domainsubagent.AgentMessage) error {
	// 1. 优先走结构化队列，保留来源、触发方式和父子代理关系。
	if s == nil || s.dependencies.TurnInputQueue == nil {
		return errors.New("turn input queue is not configured")
	}
	if structured, ok := s.dependencies.TurnInputQueue.(generationport.StructuredPendingTurnInput); ok {
		// 2. 队列负责做消息 ID 幂等和 in-flight 管理，ChatService 不再按文本猜测重复。
		if err := structured.EnqueueAgentMessage(sessionID, message); err != nil {
			return err
		}
		// 3. trigger_turn 只负责请求一次异步唤醒；真正的模型调用在 worker
		// 中重新获取会话锁，不能阻塞子代理完成通知。
		if message.Trigger == domainsubagent.AgentMessageTriggerTurn {
			s.schedulePendingTurn(sessionID)
		}
		return nil
	}
	// 3. 兼容旧队列实现；迁移完成后应删除这个匿名文本降级路径。
	if err := s.EnqueueTurnInputMessage(sessionID, message.ID, message.Content); err != nil {
		return err
	}
	if message.Trigger == domainsubagent.AgentMessageTriggerTurn {
		s.schedulePendingTurn(sessionID)
	}
	return nil
}

// schedulePendingTurn wakes an idle parent session without starting a model
// call from the child completion callback. One worker is admitted per session;
// concurrent enqueue events set requested and are coalesced by that worker.
func (s *ChatService) schedulePendingTurn(sessionID string) {
	if s == nil {
		return
	}
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		return
	}
	s.pendingWakeMu.Lock()
	if s.backgroundClosed {
		s.pendingWakeMu.Unlock()
		return
	}
	if s.pendingWakes == nil {
		s.pendingWakes = make(map[string]*pendingWakeState)
	}
	if state, exists := s.pendingWakes[sessionID]; exists {
		state.requested = true
		s.pendingWakeMu.Unlock()
		return
	}
	workerCtx, cancel := context.WithCancel(context.Background())
	s.pendingWakes[sessionID] = &pendingWakeState{cancel: cancel}
	s.backgroundWorkers.Add(1)
	s.pendingWakeMu.Unlock()
	go func() {
		defer s.backgroundWorkers.Done()
		defer cancel()
		s.runPendingTurnWorkerContext(workerCtx, sessionID)
	}()
}

func (s *ChatService) runPendingTurnWorker(sessionID string) {
	s.runPendingTurnWorkerContext(context.Background(), sessionID)
}

func (s *ChatService) runPendingTurnWorkerContext(ctx context.Context, sessionID string) {
	for {
		_, err := s.continuePendingStreamForSession(ctx, sessionID, llm.ChatStreamHandler{}, true)
		if err != nil && !errors.Is(err, ErrNoPendingParentInput) && !errors.Is(err, ErrContinuationPaused) && !errors.Is(err, context.Canceled) {
			if s.dependencies.OnPendingTurnError != nil {
				s.dependencies.OnPendingTurnError(fmt.Errorf("wake parent session %s: %w", sessionID, err))
			}
		}

		s.pendingWakeMu.Lock()
		state := s.pendingWakes[sessionID]
		if s.backgroundClosed || ctx.Err() != nil || state == nil || !state.requested {
			delete(s.pendingWakes, sessionID)
			s.pendingWakeMu.Unlock()
			return
		}
		// 1. 消费 worker 运行期间合并的下一次唤醒请求，再重新检查队列。
		state.requested = false
		s.pendingWakeMu.Unlock()
	}
}

func (s *ChatService) SetPendingInputAcknowledger(acknowledger generationport.PendingInputAcknowledger) error {
	if s == nil || s.dependencies.TurnInputQueue == nil {
		return errors.New("turn input queue is not configured")
	}
	configurer, ok := s.dependencies.TurnInputQueue.(generationport.PendingInputConfigurer)
	if !ok {
		return errors.New("turn input queue does not support acknowledgements")
	}
	configurer.SetAcknowledger(acknowledger)
	return nil
}

func (s *ChatService) SendMessageStreamForSession(ctx context.Context, sessionID string, input string, stream llm.ChatStreamHandler) (ChatResponse, error) {
	if s.dependencies.Models == nil {
		return ChatResponse{}, errors.New("llm client is nil")
	}

	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		sessionID = s.CurrentSessionID()
	}
	if sessionID == "" {
		if err := s.NewSession(ctx); err != nil {
			return ChatResponse{}, err
		}
		sessionID = s.CurrentSessionID()
	}
	//锁定会话，保证整个会话的原子性，避免信息串流
	unlock, err := s.lockSessionOperation(ctx, sessionID)
	if err != nil {
		return ChatResponse{}, err
	}
	defer unlock()
	ctx = withSessionOperationLocked(ctx, normalizeSessionOperationKey(sessionID))
	ctx, finishGeneration, err := s.beginSessionGeneration(ctx, sessionID)
	if err != nil {
		return ChatResponse{SessionID: sessionID}, err
	}
	defer finishGeneration()
	if err := s.retryUserAcceptance(ctx, sessionID); err != nil {
		return ChatResponse{SessionID: sessionID}, err
	}
	if err := s.resumeContinuations(ctx, sessionID); err != nil {
		return ChatResponse{}, err
	}
	return s.sendMessageLocked(ctx, sessionID, input, stream, "", "")
}

func (s *ChatService) sendMessageLocked(ctx context.Context, sessionID string, input string, stream llm.ChatStreamHandler, sourceID string, sourceKind string) (ChatResponse, error) {
	if s.dependencies.Models == nil {
		return ChatResponse{}, errors.New("llm client is nil")
	}
	if err := s.retryUserAcceptance(ctx, sessionID); err != nil {
		return ChatResponse{SessionID: sessionID}, err
	}
	var currentBefore *session.Session
	autoPlanAction := AutoPlanActionChat
	var err error
	// Load one stable pre-turn snapshot for both plan classification and
	// deterministic (always-mode) retrieval. AppendUserMessage deliberately
	// reloads the session after adding the new message.
	if s.dependencies.AutoPlanEnabled || s.dependencies.RetrievalContext != nil {
		if s.dependencies.SessionLoader == nil {
			return ChatResponse{}, errors.New("session loader is nil")
		}
		currentBefore, err = s.dependencies.SessionLoader.Load(ctx, sessionID)
		if err != nil {
			return ChatResponse{}, err
		}
	}
	if s.dependencies.AutoPlanEnabled {
		// The selected intent strategy classifies both new implementation work and
		// requests to resume an existing plan. The final plan-state check remains
		// local so a classifier can never execute a nonexistent or completed plan.
		autoPlanDecision := s.classifyAutoPlanRequest(ctx, currentBefore, input, stream.OnIntentTrace)
		autoPlanAction = effectiveAutoPlanAction(autoPlanDecision.Action, currentBefore)
	}

	// RAG Context 与运行时指令都位于本轮消息尾部，不改变固定 System Prompt 和历史缓存前缀。
	var retrievalInfo chatretrievalresult.Context
	// Auto mode is fully model-driven: the Agent Loop exposes knowledge_search
	// and the model decides whether to invoke it. Only always mode performs a
	// deterministic search before generation.
	if s.dependencies.RetrievalContext != nil && currentBefore != nil &&
		session.NormalizeRAGSettings(currentBefore.RAGSettings).Mode == session.RetrievalModeAlways {
		var retrievalErr error
		retrievalInfo, retrievalErr = s.dependencies.RetrievalContext.Prepare(ctx, chatretrievalcommand.Prepare{Session: currentBefore, Input: input})
		if retrievalErr != nil {
			// 前置检索失败不阻断聊天；错误随终态响应返回客户端。
			retrievalInfo.Error = retrievalErr.Error()
		}
	}
	//进行消息的追加，包括提示词等等。
	prepared, err := s.dependencies.MessageCommands.AppendUserMessage(ctx, messagecommand.AppendUserMessage{
		SessionID:               sessionID,
		Input:                   input,
		ForceAutonomousPlanning: autoPlanAction == AutoPlanActionPlanOnly || autoPlanAction == AutoPlanActionPlanExecute,
		RAGContext:              retrievalInfo.Prompt,
		SourceID:                sourceID,
		SourceKind:              sourceKind,
	})
	if err != nil {
		return ChatResponse{}, err
	}
	current := prepared.Session

	title := "New chat-" + time.Now().Format("2006-01-02 15:04:05")
	if userMessageCount(current.Messages) == 1 {
		title = titleFromInput(input)
	}
	// Durable acceptance must finish before main generation or tool execution.
	if s.dependencies.UserMessages != nil && prepared.Appended {
		if err := s.acceptUserMessage(ctx, generationcommand.PersistUserMessage{
			SessionID:          current.ID,
			Model:              current.Model,
			Title:              title,
			Input:              input,
			RuntimeInstruction: prepared.RuntimeInstruction,
			RAGContext:         prepared.RAGContext,
			AppendedMessages:   domainmessage.CloneAll(prepared.AppendedMessages),
			SessionSnapshot:    session.Clone(current),
		}); err != nil {
			return ChatResponse{SessionID: current.ID}, err
		}
	}

	switch autoPlanAction {
	case AutoPlanActionPlanExecute:
		return s.generateAndExecutePlan(ctx, current, input, title, retrievalInfo, stream)
	case AutoPlanActionPlanOnly:
		return s.generatePlanOnly(ctx, current, input, title, retrievalInfo, stream, "autonomous planning")
	case AutoPlanActionResumePlan:
		return s.executeExistingPlan(ctx, current.ID, stream, retrievalInfo)
	default:
		return s.generateAssistantForSession(ctx, current, input, title, "user request", retrievalInfo, stream, true, false)
	}
}

func (s *ChatService) classifyAutoPlanRequest(ctx context.Context, current *session.Session, input string, observe func(intentport.Trace)) AutoPlanDecision {
	classifier := s.dependencies.AutoPlanClassifier
	if classifier == nil {
		//使用兜底识别
		classifier = RuleBasedAutoPlanClassifier{}
	}
	var decision AutoPlanDecision
	var err error
	if traced, ok := classifier.(IntentTraceClassifier); ok && observe != nil {
		decision, err = traced.ClassifyWithTrace(ctx, current, input, observe)
	} else {
		decision, err = classifier.Classify(ctx, current, input)
	}
	if err != nil {
		// Classification failure must fail closed. A normal chat turn is safer
		// than unexpectedly entering a workflow that can modify the workspace.
		return AutoPlanDecision{
			Intent: AutoPlanIntentConversation,
			Action: AutoPlanActionChat,
			Reason: "auto-plan classification failed: " + err.Error(),
		}
	}
	return decision
}

// generateAndExecutePlan performs the Codex-style two-phase loop inside one
// user request: a read-only planning generation is immediately followed by
// the existing step executor. The planning snapshot is isolated from the
// live session, while its captured plan is persisted to the same session.
func (s *ChatService) generateAndExecutePlan(ctx context.Context, current *session.Session, input string, title string, retrievalInfo chatretrievalresult.Context, stream llm.ChatStreamHandler) (ChatResponse, error) {
	planning, err := s.generatePlanOnly(ctx, current, input, title, retrievalInfo, stream, "autonomous planning for execution")
	if err != nil || planning.Plan == nil || planning.Plan.Status == agentplan.StatusDone {
		return planning, err
	}
	if s.dependencies.PlanExecution == nil {
		return planning, errors.New("plan execution service is nil")
	}
	execution, err := s.dependencies.PlanExecution.Execute(ctx, plancommand.Execute{
		SessionID: current.ID, ParentRunID: planning.RunID,
		Stream: stream,
	}, nil)
	if err != nil {
		return ChatResponse{}, err
	}
	return ChatResponse{
		SessionID: execution.SessionID,
		RunID:     execution.RunID,
		Result:    execution.Result,
		Context:   execution.Context,
		Compact:   execution.Compact,
		Plan:      execution.Plan,
		Retrieval: retrievalInfo,
	}, nil
}

func (s *ChatService) generatePlanOnly(ctx context.Context, current *session.Session, input string, title string, retrievalInfo chatretrievalresult.Context, stream llm.ChatStreamHandler, reason string) (ChatResponse, error) {
	planningSession := session.Clone(current)
	planningSession.AgentMode = session.AgentModePlan
	planning, err := s.generateAssistantForSession(ctx, planningSession, input, title, reason, retrievalInfo, stream, true, false)
	if err != nil {
		return planning, err
	}
	if planning.Plan == nil || len(planning.Plan.Steps) == 0 {
		return planning, errors.New("autonomous planning did not produce executable steps")
	}
	if planning.Plan.Status == agentplan.StatusDone {
		return planning, nil
	}
	return planning, nil
}

func (s *ChatService) executeExistingPlan(ctx context.Context, sessionID string, stream llm.ChatStreamHandler, retrievalInfo chatretrievalresult.Context) (ChatResponse, error) {
	if s.dependencies.PlanExecution == nil {
		return ChatResponse{}, errors.New("plan execution service is nil")
	}
	execution, err := s.dependencies.PlanExecution.Execute(ctx, plancommand.Execute{
		SessionID: sessionID,
		Stream:    stream,
	}, nil)
	if err != nil {
		return ChatResponse{}, err
	}
	return ChatResponse{
		SessionID: execution.SessionID,
		RunID:     execution.RunID,
		Result:    execution.Result,
		Context:   execution.Context,
		Compact:   execution.Compact,
		Plan:      execution.Plan,
		Retrieval: retrievalInfo,
	}, nil
}

func shouldAutoPlanRequest(current *session.Session, input string) bool {
	if current != nil && current.Kind == session.KindSubagent {
		return false
	}
	input = strings.ToLower(strings.TrimSpace(input))
	if input == "" {
		return false
	}
	// Questions about implementation should receive a normal explanation. Only
	// imperative requests are promoted to the autonomous implementation loop;
	// otherwise phrases such as "为什么要重构" would unexpectedly edit files.
	if isImplementationQuestion(input) {
		return false
	}
	action := false
	for _, keyword := range []string{"实现", "开发", "添加", "新增", "加上", "增加", "修改", "改造", "重构", "重写", "修复", "完善", "优化", "升级", "补充", "接入", "支持", "集成", "构建", "编写", "配置", "部署", "删除", "替换", "迁移", "做一个", "写一个", "implement", "develop", "build", "add", "create", "delete", "remove", "fix", "refactor", "rewrite", "improve", "upgrade", "migrate", "feature"} {
		if strings.Contains(input, keyword) {
			action = true
			break
		}
	}
	if !action {
		return false
	}
	for _, contextKeyword := range []string{"代码", "代码库", "仓库", "项目", "功能", "需求", "组件", "接口", "后端", "前端", "安卓", "android", "api", "数据库", "文件", "git", "app", "应用", "工程", "服务", "页面", "界面", "脚本", "模块", "任务", "流程", "逻辑", "更新", "版本", "登录", "认证", "上传", "下载", "通知", "动画", "长连接", "websocket", "ws", "ota", "子智能体", "agent", "test", "测试", "编译", "部署", "repository", "service", "frontend", "backend", "typescript", "javascript", "golang", "kotlin", "java", "swift", "css", "html", "sql", "bug", "错误", "问题", "消息"} {
		if strings.Contains(input, contextKeyword) {
			return true
		}
	}
	return hasImplementationContext(current)
}

func isImplementationQuestion(input string) bool {
	input = strings.TrimSpace(strings.ToLower(input))
	if input == "" {
		return false
	}
	question := strings.HasSuffix(input, "吗") || strings.HasSuffix(input, "？") || strings.HasSuffix(input, "?")
	for _, marker := range []string{"为什么", "为何", "如何", "怎么", "能否", "是否", "可不可以", "可以吗", "能不能", "why ", "how ", "can ", "could ", "should ", "is it "} {
		if strings.HasPrefix(input, marker) || strings.Contains(input, marker) {
			question = true
			break
		}
	}
	if !question {
		return false
	}
	// Explicit imperative cues keep requests such as "能不能帮我修复" and
	// "请直接实现" in the implementation path, even when punctuated as a
	// question. "请问/请告诉" remain explanatory questions.
	for _, cue := range []string{"帮我", "请你", "请直接", "直接", "开始", "现在", "落地", "执行"} {
		if strings.Contains(input, cue) {
			return false
		}
	}
	if strings.HasPrefix(input, "请") && !strings.HasPrefix(input, "请问") && !strings.HasPrefix(input, "请告诉") && !strings.HasPrefix(input, "请解释") {
		return false
	}
	return true
}

func hasImplementationContext(current *session.Session) bool {
	if current == nil {
		return false
	}
	const maxRecentUserMessages = 8
	seen := 0
	for index := len(current.Messages) - 1; index >= 0 && seen < maxRecentUserMessages; index-- {
		message := current.Messages[index]
		if message.Role != domainmessage.RoleUser || message.IsSynthetic() {
			continue
		}
		seen++
		text := strings.ToLower(message.Text())
		for _, keyword := range []string{"代码", "代码库", "仓库", "项目", "功能", "组件", "接口", "后端", "前端", "安卓", "android", "api", "数据库", "文件", "git", "app", "应用", "工程", "服务", "页面", "脚本", "模块", "websocket", "ota", "agent", "test", "测试", "编译", "部署", "repository", "service", "typescript", "javascript", "golang", "kotlin", "java", "swift", "css", "html", "sql", "bug"} {
			if strings.Contains(text, keyword) {
				return true
			}
		}
	}
	return false
}

// 判断用户这次输入是不是在要求恢复并执行当前会话里已有的计划。
func shouldResumePlanRequest(current *session.Session, input string) bool {
	if current == nil || current.Kind == session.KindSubagent || current.CurrentPlan == nil {
		return false
	}
	if !agentplan.IsExecutableStatus(current.CurrentPlan.Status) || current.CurrentPlan.Status == agentplan.StatusDone {
		return false
	}
	switch strings.ToLower(strings.Join(strings.Fields(strings.TrimSpace(input)), " ")) {
	case "继续", "继续执行", "恢复计划", "执行计划", "开始执行", "continue", "resume", "resume plan", "execute plan", "run plan":
		return true
	default:
		return false
	}
}

func (s *ChatService) ContinueSessionStreamForSession(ctx context.Context, sessionID string, input string, syntheticReason domainmessage.SyntheticReason, stream llm.ChatStreamHandler) (ChatResponse, error) {
	return s.continueSessionStreamForSessionWithSource(ctx, sessionID, input, syntheticReason, "", "", stream)
}

func (s *ChatService) ContinueSessionStreamForMessage(ctx context.Context, sessionID string, input string, syntheticReason domainmessage.SyntheticReason, sourceID string, sourceKind string, stream llm.ChatStreamHandler) (ChatResponse, error) {
	return s.continueSessionStreamForSessionWithSource(ctx, sessionID, input, syntheticReason, sourceID, sourceKind, stream)
}

func (s *ChatService) continueSessionStreamForSessionWithSource(ctx context.Context, sessionID string, input string, syntheticReason domainmessage.SyntheticReason, sourceID string, sourceKind string, stream llm.ChatStreamHandler) (ChatResponse, error) {
	if s.dependencies.Models == nil {
		return ChatResponse{}, errors.New("llm client is nil")
	}
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		return ChatResponse{}, errors.New("session id is empty")
	}
	input = strings.TrimSpace(input)
	if input == "" {
		return ChatResponse{}, errors.New("continuation input is empty")
	}
	if syntheticReason == "" {
		return ChatResponse{}, errors.New("continuation synthetic reason is empty")
	}

	unlock, err := s.lockSessionOperation(ctx, sessionID)
	if err != nil {
		return ChatResponse{}, err
	}
	defer unlock()
	ctx = withSessionOperationLocked(ctx, normalizeSessionOperationKey(sessionID))
	ctx, finishGeneration, err := s.beginSessionGeneration(ctx, sessionID)
	if err != nil {
		return ChatResponse{SessionID: sessionID}, err
	}
	defer finishGeneration()
	if err := s.retryUserAcceptance(ctx, sessionID); err != nil {
		return ChatResponse{SessionID: sessionID}, err
	}

	prepared, err := s.dependencies.MessageCommands.AppendUserMessage(ctx, messagecommand.AppendUserMessage{
		SessionID: sessionID, Input: input, ForceChatMode: true, SyntheticReason: syntheticReason,
		SourceID: sourceID, SourceKind: sourceKind,
	})
	if err != nil {
		return ChatResponse{}, err
	}
	current := prepared.Session
	if prepared.Appended && s.dependencies.UserMessages != nil {
		if err := s.acceptUserMessage(ctx, generationcommand.PersistUserMessage{
			SessionID: current.ID, Model: current.Model, Input: input,
			RuntimeInstruction: prepared.RuntimeInstruction, RAGContext: prepared.RAGContext,
			SyntheticReason: syntheticReason, AppendedMessages: domainmessage.CloneAll(prepared.AppendedMessages), SessionSnapshot: session.Clone(current),
		}); err != nil {
			return ChatResponse{SessionID: current.ID}, err
		}
	}

	return s.generateAssistantForSession(
		ctx, current, input, "", "resume parent session from background subagent",
		chatretrievalresult.Context{}, stream, false, true,
	)
}

// ContinuePendingStreamForSession consumes messages queued for a session and
// starts one continuation turn. The queue is drained only after the session
// operation lock is acquired, so a normal user turn cannot race the delivery.
func (s *ChatService) ContinuePendingStreamForSession(ctx context.Context, sessionID string, stream llm.ChatStreamHandler) (ChatResponse, error) {
	return s.continuePendingStreamForSession(ctx, sessionID, stream, false)
}

func (s *ChatService) continuePendingStreamForSession(ctx context.Context, sessionID string, stream llm.ChatStreamHandler, background bool) (response ChatResponse, resultErr error) {
	// 1. 先锁定父会话，再领取 mailbox；普通用户输入不能与恢复 turn 交错。
	if s == nil || s.dependencies.Models == nil {
		return ChatResponse{}, errors.New("llm client is nil")
	}
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		return ChatResponse{}, errors.New("session id is empty")
	}
	if s.dependencies.TurnInputQueue == nil {
		return ChatResponse{}, errors.New("turn input queue is not configured")
	}
	unlock, err := s.lockSessionOperation(ctx, sessionID)
	if err != nil {
		return ChatResponse{}, err
	}
	defer unlock()
	ctx = withSessionOperationLocked(ctx, normalizeSessionOperationKey(sessionID))
	ctx, finishGeneration, err := s.beginSessionGeneration(ctx, sessionID)
	if err != nil {
		return ChatResponse{SessionID: sessionID}, err
	}
	defer finishGeneration()
	if err := s.retryUserAcceptance(ctx, sessionID); err != nil {
		return ChatResponse{SessionID: sessionID}, err
	}
	if background {
		var finish func()
		ctx, finish, err = s.beginContinuation(ctx, sessionID)
		if err != nil {
			return ChatResponse{}, err
		}
		defer finish()
	} else if err := s.resumeContinuations(ctx, sessionID); err != nil {
		return ChatResponse{}, err
	}

	var pendingItems []domaingeneration.PendingTurnInputItem
	if identified, ok := s.dependencies.TurnInputQueue.(generationport.IdentifiedPendingTurnInput); ok {
		// 2. 结构化队列返回的是一次性领取快照，失败时必须完整回滚。
		pendingItems = identified.DrainIdentified(sessionID)
	} else {
		for _, input := range s.dependencies.TurnInputQueue.Drain(sessionID) {
			pendingItems = append(pendingItems, domaingeneration.PendingTurnInputItem{Content: input})
		}
	}
	if len(pendingItems) == 0 {
		return ChatResponse{}, ErrNoPendingParentInput
	}
	requeue := func(items []domaingeneration.PendingTurnInputItem) error {
		// 3. 模型调用失败时恢复原顺序，下一次重试仍使用同一 SourceID。
		if len(items) == 0 {
			return nil
		}
		if releaser, ok := s.dependencies.TurnInputQueue.(generationport.PendingInputReleaser); ok {
			return releaser.RequeueIdentified(sessionID, items)
		}
		for _, item := range items {
			if err := s.dependencies.TurnInputQueue.Enqueue(sessionID, item.Content); err != nil {
				return err
			}
		}
		return nil
	}
	if identified, ok := s.dependencies.TurnInputQueue.(generationport.IdentifiedPendingTurnInput); ok {
		userItems := make([]domaingeneration.PendingTurnInputItem, 0, len(pendingItems))
		mailboxItems := make([]domaingeneration.PendingTurnInputItem, 0, len(pendingItems))
		for _, item := range pendingItems {
			if item.SourceKind == domaingeneration.PendingTurnSourceUserMessage && item.Trigger == domaingeneration.PendingTurnTriggerNextTurn {
				userItems = append(userItems, item)
				continue
			}
			mailboxItems = append(mailboxItems, item)
		}
		for index, item := range userItems {
			turnStream := stream
			var finish func(ChatResponse, error)
			if background {
				turnStream, finish = s.backgroundStreamForContext(ctx, sessionID, "", item.ID)
			}
			turnCtx := intentport.WithRequestID(ctx, item.ID)
			queuedResponse, queuedErr := s.sendMessageLocked(turnCtx, sessionID, item.Content, turnStream, item.ID, domaingeneration.PendingTurnSourceUserMessage)
			if finish != nil {
				finish(queuedResponse, queuedErr)
			}
			// A provider rejection of an image request has already been reported
			// to the queued turn's subscribers. The other items can still run.
			permanent := finish != nil && errors.Is(queuedErr, modelport.ErrImageInputRejected)
			if queuedErr != nil && !permanent {
				remaining := append(append([]domaingeneration.PendingTurnInputItem(nil), userItems[index:]...), mailboxItems...)
				return ChatResponse{}, errors.Join(queuedErr, requeue(remaining))
			}
			if ackErr := identified.Acknowledge(item.ID); ackErr != nil {
				remaining := append(append([]domaingeneration.PendingTurnInputItem(nil), userItems[index:]...), mailboxItems...)
				return ChatResponse{}, errors.Join(ackErr, requeue(remaining))
			}
			if queuedErr == nil {
				response = queuedResponse
			}
		}
		pendingItems = mailboxItems
		if len(pendingItems) == 0 {
			return response, nil
		}
	}
	var current *session.Session
	latestInput := ""
	for _, item := range pendingItems {
		input := strings.TrimSpace(item.Content)
		if input == "" {
			continue
		}
		// 4. 把队列项恢复为结构化来源，不能再只按文本追加普通用户消息。
		agentMessage := domainsubagent.AgentMessage{
			ID: item.ID, SourceTaskID: item.SourceTaskID, AuthorAgentID: item.AuthorAgentID,
			RecipientAgentID: item.RecipientAgentID, ParentTurnID: item.ParentTurnID,
			RootAgentID: item.RootAgentID, Kind: domainsubagent.AgentMessageKind(item.SourceKind),
			Content: input, Trigger: domainsubagent.AgentMessageTrigger(item.Trigger),
			Status: domainsubagent.AgentMessagePending,
		}
		if agentMessage.Kind == "" {
			agentMessage.Kind = domainsubagent.AgentMessageKindTaskResult
		}
		if agentMessage.Trigger == "" {
			agentMessage.Trigger = domainsubagent.AgentMessageTriggerQueue
		}
		prepared, appendErr := s.dependencies.MessageCommands.AppendUserMessage(ctx, messagecommand.AppendUserMessage{
			SessionID: sessionID, Input: input, ForceChatMode: true,
			SyntheticReason: domainmessage.SyntheticReasonSubagentResult,
			SourceID:        item.ID, SourceKind: string(agentMessage.Kind), SourceTaskID: item.SourceTaskID,
		})
		if appendErr != nil {
			return ChatResponse{}, errors.Join(appendErr, requeue(pendingItems))
		}
		current = prepared.Session
		latestInput = prepared.Input
		if prepared.Appended && s.dependencies.UserMessages != nil {
			// 5. 先记录父会话新增消息，模型成功后才确认 mailbox 事件完成。
			if acceptErr := s.acceptUserMessage(ctx, generationcommand.PersistUserMessage{
				SessionID: current.ID, Model: current.Model, Input: prepared.Input,
				RuntimeInstruction: prepared.RuntimeInstruction, RAGContext: prepared.RAGContext,
				SyntheticReason:  domainmessage.SyntheticReasonSubagentResult,
				AppendedMessages: domainmessage.CloneAll(prepared.AppendedMessages), SessionSnapshot: session.Clone(current),
			}); acceptErr != nil {
				return ChatResponse{SessionID: current.ID}, errors.Join(acceptErr, requeue(pendingItems))
			}

		}
	}
	if current == nil || latestInput == "" {
		return ChatResponse{}, errors.Join(errors.New("pending parent input is empty"), requeue(pendingItems))
	}
	if background {
		var completed func(ChatResponse, error)
		stream, completed = s.backgroundStreamForContext(ctx, sessionID, "", "")
		defer func() { completed(response, resultErr) }()
	}
	response, err = s.generateAssistantForSession(
		ctx, current, latestInput, "", "resume parent session from background subagent",
		chatretrievalresult.Context{}, stream, false, true,
	)
	if err != nil {
		// 6. 生成失败不确认消息，保持 durable message 可恢复。
		return ChatResponse{}, errors.Join(err, requeue(pendingItems))
	}
	if identified, ok := s.dependencies.TurnInputQueue.(generationport.IdentifiedPendingTurnInput); ok {
		// 7. 所有模型处理成功后逐个确认；确认失败的事件重新入队。
		var ackErrors []error
		var unacknowledged []domaingeneration.PendingTurnInputItem
		for _, item := range pendingItems {
			if item.ID == "" {
				continue
			}
			if ackErr := identified.Acknowledge(item.ID); ackErr != nil {
				ackErrors = append(ackErrors, ackErr)
				unacknowledged = append(unacknowledged, item)
			}
		}
		if len(unacknowledged) > 0 {
			if requeueErr := requeue(unacknowledged); requeueErr != nil {
				ackErrors = append(ackErrors, requeueErr)
			}
			return ChatResponse{}, errors.Join(ackErrors...)
		}
	}
	return response, nil
}

func userMessageCount(messages []domainmessage.Message) int {
	count := 0
	for _, message := range messages {
		if message.Role == domainmessage.RoleUser {
			count++
		}
	}
	return count
}

func (s *ChatService) RegenerateLastMessageStreamForSession(ctx context.Context, sessionID string, stream llm.ChatStreamHandler) (ChatResponse, error) {
	if s.dependencies.Models == nil {
		return ChatResponse{}, errors.New("llm client is nil")
	}
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		sessionID = s.CurrentSessionID()
	}
	unlock, err := s.lockSessionOperation(ctx, sessionID)
	if err != nil {
		return ChatResponse{}, err
	}
	defer unlock()
	ctx = withSessionOperationLocked(ctx, normalizeSessionOperationKey(sessionID))
	ctx, finishGeneration, err := s.beginSessionGeneration(ctx, sessionID)
	if err != nil {
		return ChatResponse{SessionID: sessionID}, err
	}
	defer finishGeneration()
	if err := s.retryUserAcceptance(ctx, sessionID); err != nil {
		return ChatResponse{SessionID: sessionID}, err
	}
	if err := s.resumeContinuations(ctx, sessionID); err != nil {
		return ChatResponse{}, err
	}

	prepared, err := s.dependencies.MessageCommands.PrepareRegeneration(ctx, messagecommand.PrepareRegeneration{
		SessionID: sessionID,
	})
	if err != nil {
		return ChatResponse{}, err
	}

	return s.generateAssistantForSession(ctx, prepared.Session, prepared.Input, "", "regenerate response", chatretrievalresult.Context{}, stream, true, false)
}

func (s *ChatService) ExecutePlanStreamForSession(ctx context.Context, sessionID string, stream llm.ChatStreamHandler, onPlanUpdate func(*agentplan.Plan)) (ChatResponse, error) {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		sessionID = s.CurrentSessionID()
	}
	unlock, err := s.lockSessionOperation(ctx, sessionID)
	if err != nil {
		return ChatResponse{}, err
	}
	defer unlock()
	ctx = withSessionOperationLocked(ctx, normalizeSessionOperationKey(sessionID))
	ctx, finishGeneration, err := s.beginSessionGeneration(ctx, sessionID)
	if err != nil {
		return ChatResponse{SessionID: sessionID}, err
	}
	defer finishGeneration()
	if err := s.retryUserAcceptance(ctx, sessionID); err != nil {
		return ChatResponse{SessionID: sessionID}, err
	}
	if err := s.resumeContinuations(ctx, sessionID); err != nil {
		return ChatResponse{}, err
	}

	// UpdateSink 把步骤 running/done/failed 状态实时桥接到远程协议层。
	var updates planport.UpdateSink
	if onPlanUpdate != nil {
		updates = planUpdateSinkFunc(onPlanUpdate)
	}
	result, err := s.dependencies.PlanExecution.Execute(ctx, plancommand.Execute{
		SessionID: sessionID,
		Stream:    stream,
	}, updates)
	if err != nil {
		return ChatResponse{}, err
	}
	return ChatResponse{
		SessionID: result.SessionID,
		Result:    result.Result,
		Context:   result.Context,
		Compact:   result.Compact,
		Plan:      result.Plan,
	}, nil
}

type planUpdateSinkFunc func(currentPlan *agentplan.Plan)

func (f planUpdateSinkFunc) PlanUpdated(currentPlan *agentplan.Plan) {
	f(currentPlan)
}

func (s *ChatService) generateAssistantForSession(ctx context.Context, current *session.Session, latestInput string, title string, reason string, retrievalInfo chatretrievalresult.Context, stream llm.ChatStreamHandler, capturePlan bool, forceChatMode bool) (ChatResponse, error) {
	// Normal chat can capture a Plan; internal continuations force Chat mode and skip Plan parsing.
	response, err := s.dependencies.GenerationTasks.Generate(ctx, generationcommand.GenerationTask{
		Session:            current,
		LatestInput:        latestInput,
		Title:              title,
		Reason:             reason,
		Stream:             stream,
		CapturePlan:        capturePlan,
		ForceChatMode:      forceChatMode,
		Internal:           reason == "recover plan",
		RouteIntentAllowed: reason == "user request" || reason == "autonomous planning",
	})

	return ChatResponse{
		SessionID: response.SessionID,
		RunID:     response.RunID,
		MessageID: response.MessageID,
		Result:    response.Result,
		Context:   response.Context,
		Compact:   response.Compact,
		Plan:      response.Plan,
		Retrieval: retrievalInfo,
	}, err
}

func (s *ChatService) contextInfo(ctx context.Context, current *session.Session) ContextInfo {
	return s.dependencies.ContextQueries.Info(ctx, current)
}

func (s *ChatService) NewSession(ctx context.Context) error {
	_, err := s.CreateSession(ctx, "New chat")
	return err
}

// CreateSession 原子创建一个指定标题的新会话并返回其 SessionID。
// 1.1 加会话操作锁，保证并发创建会话时的线程安全；
// 1.2 委托 SessionLifecycle.Create 创建内存与持久化会话记录；
// 1.3 返回生成的唯一 SessionID，供私聊或群聊绑定专属会话。
func (s *ChatService) CreateSession(ctx context.Context, title string) (string, error) {
	unlock, err := s.lockSessionOperation(ctx, "")
	if err != nil {
		return "", err
	}
	defer unlock()
	if strings.TrimSpace(title) == "" {
		title = "New chat"
	}
	created, err := s.dependencies.SessionLifecycle.Create(ctx, lifecyclecommand.CreateSession{Title: title})
	if err != nil {
		return "", err
	}
	return created.SessionID, nil
}

func (s *ChatService) LoadSession(ctx context.Context, sessionID string) error {
	unlock, err := s.lockSessionOperation(ctx, sessionID)
	if err != nil {
		return err
	}
	defer unlock()
	_, err = s.dependencies.SessionLifecycle.Load(ctx, lifecyclecommand.LoadSession{SessionID: sessionID})
	return err
}

func (s *ChatService) DeleteSession(ctx context.Context, sessionID string) error {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		sessionID = s.CurrentSessionID()
	}
	unlock, err := s.lockSessionLifecycle(ctx, sessionID, sessionBlockDelete)
	if err != nil {
		return err
	}
	defer unlock()
	s.discardUserAcceptance(sessionID)
	_, err = s.dependencies.SessionLifecycle.Delete(ctx, lifecyclecommand.DeleteSession{SessionID: sessionID})
	return err
}

func (s *ChatService) RenameSession(ctx context.Context, sessionID, title string) (lifecycleresult.RenameSession, error) {
	// Titles are durable metadata. Renaming neither waits for nor cancels a turn.
	return s.dependencies.SessionLifecycle.Rename(ctx, lifecyclecommand.RenameSession{SessionID: sessionID, Title: title})
}

func (s *ChatService) RestoreSession(ctx context.Context, sessionID string) error {
	sessionID = strings.TrimSpace(sessionID)
	unlock, err := s.lockSessionLifecycle(ctx, sessionID, sessionBlockRestore)
	if err != nil {
		return err
	}
	defer unlock()
	if s.dependencies.BlockSession != nil || s.dependencies.ResumeSession != nil {
		restorer, ok := s.dependencies.SessionLifecycle.(interface {
			RestoreDeleted(context.Context, lifecyclecommand.RestoreSession) (lifecycleresult.Lifecycle, error)
		})
		if !ok {
			return fmt.Errorf("%w: restore requires deleted-session metadata verification; retry ClearSession for an active session", ErrSessionPersistenceBlocked)
		}
		if _, err := restorer.RestoreDeleted(ctx, lifecyclecommand.RestoreSession{SessionID: sessionID}); err != nil {
			return err
		}
	} else if _, err := s.dependencies.SessionLifecycle.Restore(ctx, lifecyclecommand.RestoreSession{SessionID: sessionID}); err != nil {
		return err
	}
	if err := s.resumeSessionPersistence(ctx, sessionID); err != nil {
		return fmt.Errorf("session restored in store but persistence remains blocked; retry ClearSession for %s: %w", sessionID, err)
	}
	return nil
}

func (s *ChatService) ClearCurrent(ctx context.Context) error {
	return s.ClearSession(ctx, s.CurrentSessionID())
}

// ClearSession also retries a failed clear after the current session changes.
func (s *ChatService) ClearSession(ctx context.Context, sessionID string) error {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		return errors.New("session id is empty")
	}
	unlock, err := s.lockSessionLifecycle(ctx, sessionID, sessionBlockClear)
	if err != nil {
		return err
	}
	defer unlock()
	s.discardUserAcceptance(sessionID)
	if _, err := s.dependencies.SessionLifecycle.Clear(ctx, lifecyclecommand.ClearSession{SessionID: sessionID, Title: "New chat"}); err != nil {
		return fmt.Errorf("clear session %s failed; persistence remains blocked, retry ClearSession: %w", sessionID, err)
	}
	return s.resumeSessionPersistence(ctx, sessionID)
}

func (s *ChatService) ListSessions(ctx context.Context) ([]sessionresult.SessionListItem, error) {
	return s.ListSessionsWithDeleted(ctx, false)
}

func (s *ChatService) ListDeletedSessions(ctx context.Context) ([]sessionresult.SessionListItem, error) {
	return s.ListSessionsWithDeleted(ctx, true)
}

func (s *ChatService) ListSessionsWithDeleted(ctx context.Context, includeDeleted bool) ([]sessionresult.SessionListItem, error) {
	return s.dependencies.SessionQueries.ListSessions(ctx, includeDeleted)
}

func (s *ChatService) ListSessionMessages(ctx context.Context, sessionID string) ([]sessionresult.MessageListItem, error) {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		sessionID = s.CurrentSessionID()
	}
	if sessionID == "" {
		return nil, errors.New("session id is empty")
	}
	return s.dependencies.MessageQueries.ListMessages(ctx, sessionID)
}

func (s *ChatService) ListAgentRuns(ctx context.Context, sessionID string, limit int, runIDs ...string) ([]agentrunresult.Snapshot, error) {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		sessionID = s.CurrentSessionID()
	}
	if sessionID == "" {
		return nil, errors.New("session id is empty")
	}
	if s.dependencies.AgentRunQueries == nil {
		return []agentrunresult.Snapshot{}, nil
	}
	return s.dependencies.AgentRunQueries.ListSessionRuns(ctx, agentrunquery.ListSessionRuns{
		SessionID: sessionID,
		Limit:     limit,
		RunIDs:    runIDs,
	})
}

func (s *ChatService) SessionHistoryMeta(ctx context.Context, sessionID string) (sessionresult.MessageHistoryMeta, error) {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		sessionID = s.CurrentSessionID()
	}
	if sessionID == "" {
		return sessionresult.MessageHistoryMeta{}, errors.New("session id is empty")
	}
	return s.dependencies.MessageQueries.HistoryMeta(ctx, sessionID)
}

func (s *ChatService) ListSessionMessagesAfter(ctx context.Context, sessionID string, afterMessageID string, limit int) ([]sessionresult.MessageListItem, bool, error) {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		sessionID = s.CurrentSessionID()
	}
	if sessionID == "" {
		return nil, false, errors.New("session id is empty")
	}
	return s.dependencies.MessageQueries.ListMessagesAfter(ctx, sessionID, strings.TrimSpace(afterMessageID), limit)
}

func (s *ChatService) ListAssets(ctx context.Context, sessionID string, limit int) ([]sessionresult.AssetListItem, error) {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		sessionID = s.CurrentSessionID()
	}
	if sessionID == "" {
		return nil, errors.New("session id is empty")
	}
	return s.dependencies.SessionQueries.ListAssets(ctx, querycommand.ListAssets{
		SessionID: sessionID,
		Limit:     limit,
	})
}

func (s *ChatService) ListModels() []llm.ModelInfo {
	models := append([]llm.ModelInfo(nil), s.dependencies.ModelQueries.ListModels().Models...)
	if s.dependencies.RouteGroups == nil {
		return models
	}
	groups, err := s.dependencies.RouteGroups.List(context.Background())
	if err != nil {
		return models
	}
	for _, group := range groups {
		models = append(models, llm.ModelInfo{
			ID: group.SelectionID(), Name: group.Name, Provider: "route group", Enabled: group.Enabled,
			IsRouteGroup: true, RouteStrategy: string(group.Strategy),
		})
	}
	return models
}

func (s *ChatService) ListModelRouteGroups(ctx context.Context) ([]domainmodelroute.Group, error) {
	if s == nil || s.dependencies.RouteGroups == nil {
		return nil, errors.New("route group service is unavailable")
	}
	return s.dependencies.RouteGroups.List(ctx)
}

func (s *ChatService) SaveModelRouteGroup(ctx context.Context, group domainmodelroute.Group) (domainmodelroute.Group, error) {
	if s == nil || s.dependencies.RouteGroups == nil {
		return domainmodelroute.Group{}, errors.New("route group service is unavailable")
	}
	return s.dependencies.RouteGroups.Save(ctx, group)
}

func (s *ChatService) DeleteModelRouteGroup(ctx context.Context, id string) error {
	if s == nil || s.dependencies.RouteGroups == nil {
		return errors.New("route group service is unavailable")
	}
	return s.dependencies.RouteGroups.Delete(ctx, id)
}

func (s *ChatService) ListSkills(ctx context.Context) ([]skill.Skill, error) {
	result, err := s.dependencies.SkillCatalog.List(ctx, skillquery.ListSkills{Refresh: true})
	return result.Skills, err
}

func (s *ChatService) ReloadSkills(ctx context.Context, reason string) ([]skill.Skill, error) {
	skills, err := s.ListSkills(ctx)
	if err != nil {
		return nil, err
	}
	s.emitSkillReloadedHook(ctx, len(skills), reason)
	return skills, nil
}

func (s *ChatService) SkillRoot() string {
	return s.dependencies.SkillCatalog.Root()
}

func (s *ChatService) SwitchModel(ctx context.Context, modelID string) error {
	return s.SwitchModelForSession(ctx, s.CurrentSessionID(), modelID)
}

func (s *ChatService) SwitchModelForSession(ctx context.Context, sessionID string, modelID string) error {
	return s.withSessionOperation(ctx, sessionID, func() error {
		return s.dependencies.SessionSettings.SwitchModel(ctx, settingscommand.SwitchModel{
			SessionID: sessionID,
			ModelID:   modelID,
		})
	})
}

func (s *ChatService) SetPermissionMode(ctx context.Context, mode string) error {
	return s.SetPermissionModeForSession(ctx, s.CurrentSessionID(), mode)
}

func (s *ChatService) SetPermissionModeForSession(ctx context.Context, sessionID string, mode string) error {
	return s.withSessionOperation(ctx, sessionID, func() error {
		return s.dependencies.SessionSettings.SetPermissionMode(ctx, settingscommand.SetPermissionMode{
			SessionID: sessionID,
			Mode:      mode,
		})
	})
}

func (s *ChatService) SetAgentMode(ctx context.Context, mode string) error {
	return s.SetAgentModeForSession(ctx, s.CurrentSessionID(), mode)
}

func (s *ChatService) SetAgentModeForSession(ctx context.Context, sessionID string, mode string) error {
	return s.withSessionOperation(ctx, sessionID, func() error {
		return s.dependencies.SessionSettings.SetAgentMode(ctx, settingscommand.SetAgentMode{
			SessionID: sessionID,
			Mode:      mode,
		})
	})
}

func (s *ChatService) SetContextWindowK(ctx context.Context, windowK int) error {
	return s.SetContextWindowKForSession(ctx, s.CurrentSessionID(), windowK)
}

func (s *ChatService) SetContextWindowKForSession(ctx context.Context, sessionID string, windowK int) error {
	return s.withSessionOperation(ctx, sessionID, func() error {
		return s.dependencies.SessionSettings.SetContextWindow(ctx, settingscommand.SetContextWindow{
			SessionID: sessionID,
			WindowK:   windowK,
		})
	})
}

func (s *ChatService) SetGenerationSettings(ctx context.Context, settings generation.Settings) error {
	return s.SetGenerationSettingsForSession(ctx, s.CurrentSessionID(), settings)
}

func (s *ChatService) SetGenerationSettingsForSession(ctx context.Context, sessionID string, settings generation.Settings) error {
	return s.withSessionOperation(ctx, sessionID, func() error {
		return s.dependencies.SessionSettings.SetGenerationSettings(ctx, settingscommand.SetGenerationSettings{
			SessionID: sessionID,
			Settings:  settings,
		})
	})
}

func (s *ChatService) SetStyleInstruction(ctx context.Context, instruction string) error {
	return s.SetStyleInstructionForSession(ctx, s.CurrentSessionID(), instruction)
}

func (s *ChatService) SetStyleInstructionForSession(ctx context.Context, sessionID string, instruction string) error {
	return s.withSessionOperation(ctx, sessionID, func() error {
		return s.dependencies.SessionSettings.SetStyleInstruction(ctx, settingscommand.SetStyleInstruction{
			SessionID:   sessionID,
			Instruction: instruction,
		})
	})
}

func (s *ChatService) SetRAGSettings(ctx context.Context, settings session.RAGSettings) error {
	return s.SetRAGSettingsForSession(ctx, s.CurrentSessionID(), settings)
}

func (s *ChatService) SetRAGSettingsForSession(ctx context.Context, sessionID string, settings session.RAGSettings) error {
	return s.withSessionOperation(ctx, sessionID, func() error {
		return s.dependencies.SessionSettings.SetRAGSettings(ctx, settingscommand.SetRAGSettings{
			SessionID: sessionID,
			Settings:  settings,
		})
	})
}

func (s *ChatService) SetToolAllowlistForSession(ctx context.Context, sessionID string, allowed []string, enforce bool) error {
	return s.withSessionOperation(ctx, sessionID, func() error {
		settings, ok := s.dependencies.SessionSettings.(interface {
			SetToolAllowlist(context.Context, string, []string, bool) error
		})
		if !ok {
			return errors.New("session settings do not support tool allowlists")
		}
		return settings.SetToolAllowlist(ctx, sessionID, allowed, enforce)
	})
}

func (s *ChatService) CurrentSessionPreferences(ctx context.Context) (SessionPreferencesView, error) {
	return s.SessionPreferencesForSession(ctx, s.CurrentSessionID())
}

func (s *ChatService) SessionPreferencesForSession(ctx context.Context, sessionID string) (SessionPreferencesView, error) {
	sessionID = strings.TrimSpace(sessionID)
	if sessionID == "" {
		return SessionPreferencesView{}, errors.New("session id is empty")
	}
	unlock, err := s.lockSessionOperation(ctx, sessionID)
	if err != nil {
		return SessionPreferencesView{}, err
	}
	defer unlock()
	current, err := s.dependencies.SessionLoader.Load(ctx, sessionID)
	if err != nil {
		return SessionPreferencesView{}, err
	}
	modelDefaults := generation.Settings{}
	if s.dependencies.ModelMetadata != nil {
		modelID := current.Model
		if groupID, isGroup := domainmodelroute.ParseSelectionID(modelID); isGroup {
			if s.dependencies.RouteGroups == nil {
				return SessionPreferencesView{}, fmt.Errorf("route group is unavailable: %s", groupID)
			}
			group, err := s.dependencies.RouteGroups.Get(ctx, groupID)
			if err != nil {
				return SessionPreferencesView{}, fmt.Errorf("load route group: %w", err)
			}
			if !group.Enabled {
				return SessionPreferencesView{}, fmt.Errorf("route group is disabled: %s", group.Name)
			}
			allowed := make(map[string]bool, len(group.Members))
			for _, memberID := range group.Members {
				allowed[memberID] = true
			}
			for index := len(current.Messages) - 1; index >= 0; index-- {
				message := current.Messages[index]
				if message.Role == domainmessage.RoleAssistant && message.RequestContext != nil && allowed[message.RequestContext.Model] {
					if s.dependencies.Models == nil || s.dependencies.Models.GetModel(message.RequestContext.Model) != nil {
						modelID = message.RequestContext.Model
						break
					}
				}
			}
			if _, stillGroup := domainmodelroute.ParseSelectionID(modelID); stillGroup {
				modelID = ""
				for _, memberID := range group.Members {
					if s.dependencies.Models == nil || s.dependencies.Models.GetModel(memberID) != nil {
						modelID = memberID
						break
					}
				}
			}
		}
		info, ok := s.dependencies.ModelMetadata.GetModelInfo(modelID)
		if !ok {
			return SessionPreferencesView{}, fmt.Errorf("model metadata not found: %s", modelID)
		}
		modelDefaults = info.DefaultGenerationSettings
	}
	effective, err := generation.Resolve(modelDefaults, current.GenerationSettings)
	if err != nil {
		return SessionPreferencesView{}, err
	}
	return SessionPreferencesView{
		SessionOverrides: generation.Clone(current.GenerationSettings),
		ModelDefaults:    generation.Clone(modelDefaults),
		Effective:        effective,
		StyleInstruction: current.StyleInstruction,
		RAGSettings:      session.CloneRAGSettings(current.RAGSettings),
	}, nil
}

func (s *ChatService) emitSessionChangedHook(ctx context.Context, sessionID string, reason string) {
	if s.dependencies.Events != nil {
		s.dependencies.Events.SessionChanged(ctx, sessionID, reason)
	}
}

func (s *ChatService) emitSkillReloadedHook(ctx context.Context, skillCount int, reason string) {
	if s.dependencies.Events != nil {
		s.dependencies.Events.SkillReloaded(ctx, skillCount, reason)
	}
}

func (s *ChatService) CompactCurrentSession(ctx context.Context) (ContextInfo, error) {
	return s.CompactSession(ctx, s.CurrentSessionID())
}

func (s *ChatService) CompactSession(ctx context.Context, sessionID string) (ContextInfo, error) {
	unlock, err := s.lockSessionOperation(ctx, sessionID)
	if err != nil {
		return ContextInfo{}, err
	}
	defer unlock()
	return s.dependencies.SessionCompaction.Compact(ctx, compactioncommand.CompactSession{SessionID: sessionID})
}

func (s *ChatService) ListImageModelConfigs(ctx context.Context) ([]domainimagemodel.Summary, string, error) {
	if s == nil || s.dependencies.ImageModelConfig == nil {
		return nil, "", errors.New("image model configuration is not available")
	}
	return s.dependencies.ImageModelConfig.List(ctx)
}
func (s *ChatService) AddImageModelConfig(ctx context.Context, config domainimagemodel.Config) (imageresult.MutationResult, error) {
	if s == nil || s.dependencies.ImageModelConfig == nil {
		return imageresult.MutationResult{}, errors.New("image model configuration is not available")
	}
	return s.dependencies.ImageModelConfig.Add(ctx, config)
}
func (s *ChatService) TestImageModelConfig(ctx context.Context, config domainimagemodel.Config) (imageresult.TestResult, error) {
	if s == nil || s.dependencies.ImageModelConfig == nil {
		return imageresult.TestResult{}, errors.New("image model configuration is not available")
	}
	return s.dependencies.ImageModelConfig.Test(ctx, config)
}
func (s *ChatService) UpdateImageModelConfig(ctx context.Context, config domainimagemodel.Config) (imageresult.MutationResult, error) {
	if s == nil || s.dependencies.ImageModelConfig == nil {
		return imageresult.MutationResult{}, errors.New("image model configuration is not available")
	}
	return s.dependencies.ImageModelConfig.Update(ctx, config)
}
func (s *ChatService) DeleteImageModelConfig(ctx context.Context, id string) (imageresult.MutationResult, error) {
	if s == nil || s.dependencies.ImageModelConfig == nil {
		return imageresult.MutationResult{}, errors.New("image model configuration is not available")
	}
	return s.dependencies.ImageModelConfig.Delete(ctx, id)
}
func (s *ChatService) SetImageModelEnabled(ctx context.Context, id string, enabled bool) (imageresult.MutationResult, error) {
	if s == nil || s.dependencies.ImageModelConfig == nil {
		return imageresult.MutationResult{}, errors.New("image model configuration is not available")
	}
	return s.dependencies.ImageModelConfig.SetEnabled(ctx, id, enabled)
}
func (s *ChatService) SetDefaultImageModel(ctx context.Context, id string) (imageresult.MutationResult, error) {
	if s == nil || s.dependencies.ImageModelConfig == nil {
		return imageresult.MutationResult{}, errors.New("image model configuration is not available")
	}
	return s.dependencies.ImageModelConfig.SetDefault(ctx, id)
}

func (s *ChatService) AddModelConfig(ctx context.Context, command modelcommand.AddConfig) error {
	_, err := s.dependencies.ModelConfig.AddConfig(ctx, command)
	return err
}

func (s *ChatService) UpdateModelConfig(ctx context.Context, command modelcommand.UpdateConfig) error {
	_, err := s.dependencies.ModelConfig.UpdateConfig(ctx, command)
	return err
}

func (s *ChatService) SetModelEnabled(ctx context.Context, command modelcommand.SetEnabled) error {
	_, err := s.dependencies.ModelConfig.SetEnabled(ctx, command)
	return err
}

func (s *ChatService) SetDefaultModel(ctx context.Context, command modelcommand.SetDefault) error {
	_, err := s.dependencies.ModelConfig.SetDefault(ctx, command)
	return err
}

func (s *ChatService) DeleteModelConfig(ctx context.Context, command modelcommand.DeleteConfig) error {
	_, err := s.dependencies.ModelConfig.DeleteConfig(ctx, command)
	return err
}

func (s *ChatService) TestModelConfig(ctx context.Context, command modelcommand.AddConfig) (int64, error) {
	result, err := s.dependencies.ModelConfig.TestConfig(ctx, command)
	if err != nil {
		return 0, err
	}
	return result.LatencyMS, nil
}

func (s *ChatService) CurrentSessionID() string {
	return s.dependencies.CurrentState.State().SessionID
}

func (s *ChatService) CurrentModelID() string {
	return s.dependencies.CurrentState.State().ModelID
}

func (s *ChatService) CurrentPermissionMode() session.PermissionMode {
	return s.dependencies.CurrentState.State().PermissionMode
}

func (s *ChatService) CurrentAgentMode() session.AgentMode {
	return s.dependencies.CurrentState.State().AgentMode
}

func (s *ChatService) CurrentPlan() *agentplan.Plan {
	return s.dependencies.CurrentState.State().Plan
}

func (s *ChatService) CurrentContextWindowK() int {
	return s.dependencies.CurrentState.State().ContextWindowK
}

func (s *ChatService) CurrentUsage() llm.TokenUsage {
	return s.dependencies.CurrentState.State().Usage
}

func (s *ChatService) CurrentLastUsage() llm.TokenUsage {
	return s.dependencies.CurrentState.State().LastUsage
}

func (s *ChatService) CurrentContextInfo() ContextInfo {
	current, err := s.dependencies.CurrentState.CurrentSession()
	if err != nil {
		return ContextInfo{WindowK: contextmgr.DefaultWindowK}
	}

	return s.contextInfo(context.Background(), current)
}

func (s *ChatService) ContextInfoForSession(ctx context.Context, sessionID string) (ContextInfo, error) {
	state, err := s.ContextStateForSession(ctx, sessionID)
	return state.Info, err
}

func (s *ChatService) ContextStateForSession(ctx context.Context, sessionID string) (ContextState, error) {
	unlock, err := s.lockSessionOperation(ctx, sessionID)
	if err != nil {
		return ContextState{Info: ContextInfo{WindowK: contextmgr.DefaultWindowK}}, err
	}
	defer unlock()
	current, err := s.ensureSessionInMemory(ctx, sessionID, false)
	if err != nil {
		return ContextState{Info: ContextInfo{WindowK: contextmgr.DefaultWindowK}}, err
	}
	info := s.contextInfo(ctx, current)
	// 以已经完成校验的 Snapshot 为准，不能直接返回 Session 中可能失效的旧指针。
	checkpoint := info.Checkpoint
	summary := current.Summary
	if checkpoint != nil {
		summary = checkpoint.DisplaySummary()
	}
	return ContextState{Info: info, Summary: summary, Checkpoint: checkpoint}, nil
}

func (s *ChatService) ensureSessionInMemory(ctx context.Context, sessionID string, setCurrent bool) (*session.Session, error) {
	return s.dependencies.SessionLoader.EnsureInMemory(ctx, loadcommand.EnsureInMemory{
		SessionID:  sessionID,
		SetCurrent: setCurrent,
	})
}

func (s *ChatService) withSessionOperation(ctx context.Context, sessionID string, operation func() error) error {
	unlock, err := s.lockSessionOperation(ctx, sessionID)
	if err != nil {
		return err
	}
	defer unlock()
	return operation()
}

func (s *ChatService) lockSessionOperation(ctx context.Context, sessionID string) (func(), error) {
	//只会运行一次，创建会话管理机制
	s.operationInit.Do(func() { s.operations = newSessionOperationCoordinator() })
	return s.operations.lock(ctx, sessionID)
}

func (s *ChatService) acceptUserMessage(ctx context.Context, command generationcommand.PersistUserMessage) error {
	if s.dependencies.UserMessages == nil {
		return nil
	}
	if durable, ok := s.dependencies.UserMessages.(planport.UserMessageAcceptor); ok {
		if err := s.reserveUserAcceptance(command.SessionID); err != nil {
			return err
		}
		command.AppendedMessages = domainmessage.CloneAll(command.AppendedMessages)
		command.SessionSnapshot = session.Clone(command.SessionSnapshot)
		s.userAcceptanceMu.Lock()
		if s.pendingUserAcceptance == nil {
			s.pendingUserAcceptance = make(map[string]generationcommand.PersistUserMessage)
		}
		s.pendingUserAcceptance[command.SessionID] = command
		s.userAcceptanceMu.Unlock()
		accepted := command
		accepted.AppendedMessages = domainmessage.CloneAll(command.AppendedMessages)
		accepted.SessionSnapshot = session.Clone(command.SessionSnapshot)
		if err := durable.AcceptUserMessage(ctx, accepted); err != nil {
			return fmt.Errorf("accept user message persistence: %w", err)
		}
		s.userAcceptanceMu.Lock()
		delete(s.pendingUserAcceptance, command.SessionID)
		s.userAcceptanceMu.Unlock()
		s.releaseUserAcceptance(command.SessionID)
		return nil
	}
	s.dependencies.UserMessages.PersistUserMessage(command)
	return nil
}

func (s *ChatService) retryUserAcceptance(ctx context.Context, sessionID string) error {
	s.userAcceptanceMu.Lock()
	command, pending := s.pendingUserAcceptance[sessionID]
	s.userAcceptanceMu.Unlock()
	if !pending {
		return nil
	}
	return s.acceptUserMessage(ctx, command)
}

func (s *ChatService) discardUserAcceptance(sessionID string) {
	s.userAcceptanceMu.Lock()
	delete(s.pendingUserAcceptance, sessionID)
	s.userAcceptanceMu.Unlock()
	s.releaseUserAcceptance(sessionID)
}

// lockSessionLifecycle fences new turns, cancels and waits for the current turn,
// then persists the tombstone while holding the session operation lock.
func (s *ChatService) lockSessionLifecycle(ctx context.Context, sessionID, reason string) (func(), error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if sessionID == "" {
		return nil, errors.New("session id is empty")
	}
	if isSessionOperationLocked(ctx, normalizeSessionOperationKey(sessionID)) {
		return nil, errors.New("session lifecycle operation cannot run from its active generation")
	}
	s.lifecycleInit.Do(func() { s.lifecycleOperations = newSessionOperationCoordinator() })
	releaseLifecycle, err := s.lifecycleOperations.lock(ctx, sessionID)
	if err != nil {
		return nil, err
	}
	fail := func(err error) (func(), error) {
		releaseLifecycle()
		return nil, err
	}
	s.generationMu.Lock()
	if s.lifecycleBlocks == nil {
		s.lifecycleBlocks = make(map[string]string)
	}
	if s.fileUploadEpochs == nil {
		s.fileUploadEpochs = make(map[string]uint64)
	}
	s.fileUploadEpochs[sessionID]++
	if reason != sessionBlockRestore || s.lifecycleBlocks[sessionID] != sessionBlockClear {
		s.lifecycleBlocks[sessionID] = reason
	}
	active := s.generations[sessionID]
	if active != nil {
		active.cancel()
	}
	s.generationMu.Unlock()
	if active != nil {
		select {
		case <-ctx.Done():
			return fail(ctx.Err())
		case <-active.done:
		}
	}
	releaseOperation, err := s.lockSessionOperation(ctx, sessionID)
	if err != nil {
		return fail(err)
	}
	if s.dependencies.BlockSession != nil {
		if err := s.dependencies.BlockSession(ctx, sessionID); err != nil {
			releaseOperation()
			return fail(fmt.Errorf("block session %s before %s: %w", sessionID, reason, err))
		}
	}
	if err := s.PauseSessionContinuations(ctx, sessionID); err != nil {
		releaseOperation()
		return fail(err)
	}
	return func() {
		releaseOperation()
		releaseLifecycle()
	}, nil
}

func (s *ChatService) resumeSessionPersistence(ctx context.Context, sessionID string) error {
	if s.dependencies.ResumeSession != nil {
		if err := s.dependencies.ResumeSession(ctx, sessionID); err != nil {
			return fmt.Errorf("%w: session %s resume failed; retry ClearSession: %w", ErrSessionPersistenceBlocked, sessionID, err)
		}
	}
	s.generationMu.Lock()
	delete(s.lifecycleBlocks, sessionID)
	s.generationMu.Unlock()
	return nil
}

func (s *ChatService) sessionPersistenceBlockedLocked(sessionID string) error {
	reason := s.lifecycleBlocks[sessionID]
	if reason == "" {
		return nil
	}
	recovery := "retry RestoreSession for this session"
	if reason == sessionBlockClear {
		recovery = "retry ClearSession for this session"
	} else if reason == sessionBlockDelete {
		recovery = "retry DeleteSession or explicitly RestoreSession for this session"
	}
	return fmt.Errorf("%w: session %s is blocked by %s; %s", ErrSessionPersistenceBlocked, sessionID, reason, recovery)
}

// Registration shares a mutex with destructive lifecycle admission, so a
// concurrent clear/delete either cancels this generation or prevents its start.
func (s *ChatService) beginSessionGeneration(ctx context.Context, sessionID string) (context.Context, func(), error) {
	if ctx == nil {
		ctx = context.Background()
	}
	s.generationMu.Lock()
	defer s.generationMu.Unlock()
	if err := ctx.Err(); err != nil {
		return ctx, nil, err
	}
	if err := s.sessionPersistenceBlockedLocked(sessionID); err != nil {
		return ctx, nil, err
	}
	if s.generations == nil {
		s.generations = make(map[string]*sessionGeneration)
	}
	if s.generations[sessionID] != nil {
		return ctx, nil, errors.New("session generation is already running")
	}
	if _, durable := s.dependencies.UserMessages.(planport.UserMessageAcceptor); durable {
		if err := s.reserveUserAcceptance(sessionID); err != nil {
			return ctx, nil, err
		}
		s.userAcceptanceMu.Lock()
		s.userAcceptanceSlots[sessionID] = true
		s.userAcceptanceMu.Unlock()
	}
	ctx, cancel := context.WithCancel(ctx)
	state := &sessionGeneration{cancel: cancel, done: make(chan struct{})}
	s.generations[sessionID] = state
	var once sync.Once
	return ctx, func() {
		once.Do(func() {
			cancel()
			s.generationMu.Lock()
			if s.generations[sessionID] == state {
				delete(s.generations, sessionID)
			}
			s.finishUserAcceptance(sessionID)
			close(state.done)
			s.generationMu.Unlock()
		})
	}, nil
}

func titleFromInput(input string) string {
	text := strings.TrimSpace(input)
	if text == "" {
		return "New chat"
	}

	const maxTitleLength = 30
	if len([]rune(text)) <= maxTitleLength {
		return text
	}

	runes := []rune(text)
	return string(runes[:maxTitleLength]) + "..."
}
