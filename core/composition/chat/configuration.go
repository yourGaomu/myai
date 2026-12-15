package chat

import (
	"context"
	"log"
	"time"

	generationadapter "myai/core/adapter/chat/generation"
	pendinginput "myai/core/adapter/chat/pendinginput"
	taskrecorder "myai/core/adapter/history/taskrecorder"
	hookevents "myai/core/adapter/hook/events"
	hooklifecycle "myai/core/adapter/hook/lifecycle"
	uuidadapter "myai/core/adapter/id/uuid"
	modelusage "myai/core/adapter/modelusage/session"
	chatmessagemapper "myai/core/adapter/persistence/chatmessage/mapper"
	chatmessagerepository "myai/core/adapter/persistence/chatmessage/repository"
	toolrecordsrepository "myai/core/adapter/persistence/toolrecords/repository"
	sessionplanstate "myai/core/adapter/plan/sessionstate"
	memorysession "myai/core/adapter/session/memory"
	toolcatalog "myai/core/adapter/tool/catalog"
	toolexecutor "myai/core/adapter/tool/executor"
	agentrunapi "myai/core/application/agentrun/api"
	agentrunservice "myai/core/application/agentrun/service"
	compactionservice "myai/core/application/chat/compaction/service"
	chatcontextservice "myai/core/application/chat/context/service"
	generationcommand "myai/core/application/chat/generation/command"
	generationservice "myai/core/application/chat/generation/service"
	planservice "myai/core/application/chat/plan/service"
	chatretrievalapi "myai/core/application/chat/retrieval/api"
	chatretrievalservice "myai/core/application/chat/retrieval/service"
	imagemodelapi "myai/core/application/imagemodel/api"
	searchapi "myai/core/application/knowledge/search/api"
	modelservice "myai/core/application/model/service"
	modelrouteservice "myai/core/application/modelroute/service"
	planserviceapp "myai/core/application/plan/service"
	runtimeservice "myai/core/application/runtime/service"
	bootstrapservice "myai/core/application/session/bootstrap/service"
	sessioncommand "myai/core/application/session/command"
	currentservice "myai/core/application/session/current/service"
	lifecycleservice "myai/core/application/session/lifecycle/service"
	loadservice "myai/core/application/session/load/service"
	messageservice "myai/core/application/session/message/service"
	persistenceservice "myai/core/application/session/persistence/service"
	queryservice "myai/core/application/session/query/service"
	settingsservice "myai/core/application/session/settings/service"
	skillservice "myai/core/application/skill/service"
	domainmessage "myai/core/domain/message"
	"myai/core/hook"
	agentrunport "myai/core/port/agentrun"
	asyncport "myai/core/port/async"
	cacheport "myai/core/port/cache"
	filesport "myai/core/port/files"
	historyport "myai/core/port/history"
	imagemodelport "myai/core/port/imagemodel"
	modelport "myai/core/port/model"
	modelrouteport "myai/core/port/modelroute"
	outboxport "myai/core/port/outbox"
	persistenceport "myai/core/port/persistence"
	repository "myai/core/port/repository"
	"myai/core/service"
	"myai/core/session"
	"myai/core/skill"
	"myai/core/tool"
)

const (
	defaultUserID     = "local"
	currentSessionTTL = 24 * time.Hour
)

type ModelRegistry interface {
	modelport.MutableRegistry
	modelport.MetadataProvider
}

type Configuration struct {
	// Configuration 只接收进程已经创建好的基础设施，BuildDependencies 再把它们装配成应用服务。
	Models              ModelRegistry
	ImageModels         imagemodelport.Registry
	ImageModelConfig    imagemodelapi.ConfigService
	ModelFactory        modelport.Factory
	Sessions            *memorysession.Store
	Store               persistenceport.Store
	Cache               cacheport.CurrentSessionCache
	Async               asyncport.Executor
	Tools               *tool.RegisterTools
	Skills              *skill.Manager
	Hooks               *hook.Manager
	DefaultModel        string
	DefaultWorkspace    string
	UserID              string
	KnowledgeSearch     searchapi.Service
	AgentRuns           agentrunport.Repository
	AgentRunOwnerID     string
	AgentRunObserver    agentrunport.CompletionObserver
	IntentController    *service.IntentController
	HistoryStoreFactory historyport.StoreFactory
	PersistenceQueue    *generationadapter.SessionQueue
	AssetFiles          filesport.Service
}

func NewService(configuration Configuration) *service.ChatService {
	return service.NewChatService(BuildDependencies(configuration))
}

func BuildDependencies(configuration Configuration) service.ChatDependencies {
	// 本函数是聊天模块唯一的 composition root。阅读“接口最终由谁实现”时，应从这里开始。
	userID := configuration.UserID
	if userID == "" {
		userID = defaultUserID
	}
	var routeGroupRepository modelrouteport.Repository
	if repository, ok := configuration.Store.(modelrouteport.Repository); ok {
		routeGroupRepository = repository
	}
	routeGroups := modelrouteservice.Service{
		Repository: routeGroupRepository,
		Models:     configuration.Models, Metadata: configuration.Models,
		Usage: modelusage.Checker{Sessions: configuration.Store},
	}
	var runCommands agentrunapi.CommandService
	var runQueries agentrunapi.QueryService
	if configuration.AgentRuns != nil {
		baseCommands := agentrunservice.CommandService{Repository: configuration.AgentRuns, IDs: uuidadapter.Generator{}, OwnerID: configuration.AgentRunOwnerID}
		runCommands = baseCommands
		if configuration.AgentRunObserver != nil {
			runCommands = agentrunservice.ObservingCommandService{Inner: baseCommands, Observer: configuration.AgentRunObserver}
		}
		runQueries = agentrunservice.QueryService{Repository: configuration.AgentRuns}
	}

	// 第一组：会话加载、生命周期、查询和设置用例。
	loader := loadservice.LoadService{
		Memory:   configuration.Sessions,
		Sessions: configuration.Store,
		Messages: configuration.Store,
	}
	lifecycle := lifecycleservice.LifecycleService{
		Memory:   configuration.Sessions,
		Loader:   loader,
		Sessions: configuration.Store,
		Messages: configuration.Store,
	}
	settings := settingsservice.SettingsService{
		Memory:      configuration.Sessions,
		Loader:      loader,
		Models:      configuration.Models,
		RouteGroups: routeGroupRepository,
	}
	sessionQueries := queryservice.SessionQueryService{
		Sessions: configuration.Store,
		Assets:   configuration.Store,
	}
	messageQueries := queryservice.MessageQueryService{
		Store:         configuration.Store,
		Memory:        configuration.Sessions,
		MemoryRecords: chatmessagemapper.Mapper{IDs: uuidadapter.Generator{}},
	}
	runtimePrompts := runtimeservice.NewSessionPromptProvider(configuration.Skills)
	messageCommands := messageservice.CommandService{
		Loader:              loader,
		Memory:              configuration.Sessions,
		RuntimeInstructions: runtimePrompts,
	}
	currentState := currentservice.StateQueryService{
		Memory:       configuration.Sessions,
		DefaultModel: configuration.DefaultModel,
	}
	sessionPersistence := persistenceservice.PersistenceService{
		Sessions:     configuration.Store,
		Memory:       configuration.Sessions,
		DefaultModel: configuration.DefaultModel,
	}

	currentSession := currentservice.SessionService{
		Cache:  configuration.Cache,
		UserID: userID,
		TTL:    currentSessionTTL,
	}
	// 第二组：把应用层消息写入请求适配为具体仓库写入，并通过线程池异步落库。
	messageWriter := chatmessagerepository.Writer{
		Messages:    configuration.Store,
		Sessions:    sessionPersistence,
		Transcripts: configuration.Store,
		IDs:         uuidadapter.Generator{},
	}
	asyncTasks := runtimeservice.AsyncTaskService{Executor: configuration.Async}
	sessionQueue := configuration.PersistenceQueue
	if sessionQueue == nil {
		sessionQueue = generationadapter.NewSessionQueue(asyncTasks)
	}
	attachmentReader, _ := configuration.Store.(repository.SessionAttachmentReader)
	lookupSessionAsset := sessionAssetLookup(configuration.Store, attachmentReader, sessionQueue, configuration.DefaultWorkspace)
	var submitRecords func(context.Context, outboxport.Batch) error
	if sessionQueue.Durable() {
		submitRecords = sessionQueue.SubmitRecords
	}
	sessionQueue.OnPanic = func(err error) {
		log.Print(err)
	}
	messageCommands.Regeneration = generationadapter.RegenerationPersistence{
		Messages: messageWriter,
		Queue:    sessionQueue,
		OnError: func(err error) {
			log.Print(err)
		},
	}
	userMessages := generationadapter.UserMessagePersistence{
		Messages: messageWriter,
		Queue:    sessionQueue,
		Async:    asyncTasks,
		OnError: func(err error) {
			log.Print(err)
		},
	}

	// 第三组：生成链路。固定系统提示词保留在 Session，Plan/Skill 作为每轮运行时指令注入。
	contexts := chatcontextservice.SnapshotService{}
	var retrievalContext chatretrievalapi.ContextPreparer
	if configuration.KnowledgeSearch != nil {
		retrievalContext = chatretrievalservice.ContextService{
			Search:    configuration.KnowledgeSearch,
			Policy:    chatretrievalservice.DefaultTriggerPolicy{},
			Formatter: chatretrievalservice.ContextFormatter{},
		}
	}
	contextQueries := chatcontextservice.QueryService{
		Contexts: contexts,
	}
	summaryStore := generationadapter.SummaryStore{
		Sessions: sessionPersistence,
		Memory:   configuration.Sessions,
	}
	responseCommit := generationservice.ResponseCommitService{
		Memory:       configuration.Sessions,
		PlanCapturer: planserviceapp.CaptureService{},
	}
	compactor := compactionservice.CompactService{
		Contexts:   contexts,
		Summarizer: compactionservice.SummaryService{},
		Summaries:  summaryStore,
	}

	// 工具执行器统一处理本地工具和 MCP 工具，并在同一位置接入 Hook 与执行记录。
	toolExecutor := toolexecutor.Executor{
		Registry: configuration.Tools,
		Hooks: toolexecutor.HookBridge{
			Hooks: configuration.Hooks,
			OnPostError: func(err error) {
				log.Printf("post tool hook failed: %v", err)
			},
		},
	}
	turnHooks := hooklifecycle.Bridge{Hooks: configuration.Hooks}
	turnInputQueue := pendinginput.NewQueue()
	agentLoop := generationservice.AgentLoopService{
		Sessions:           configuration.Sessions,
		Contexts:           contexts,
		Tools:              toolcatalog.Catalog{Tools: configuration.Tools},
		ToolExecutor:       toolExecutor,
		Compactor:          compactor,
		TurnHooks:          turnHooks,
		PendingInput:       turnInputQueue,
		AssetFiles:         configuration.AssetFiles,
		LookupSessionAsset: lookupSessionAsset,
		OnMessagesAccepted: func(ctx context.Context, current *session.Session, messages []domainmessage.Message) error {
			if current == nil || len(messages) == 0 {
				return nil
			}
			return userMessages.AcceptUserMessage(ctx, generationcommand.PersistUserMessage{
				SessionID: current.ID, Model: current.Model, Input: messages[len(messages)-1].Text(),
				AppendedMessages: domainmessage.CloneAll(messages), SessionSnapshot: session.Clone(current),
			})
		},
		OnMessagesAppended: func(current *session.Session, messages []domainmessage.Message) {
			// 1. 将环境、计划、mailbox 和中间回答写入同一持久化队列，保持会话顺序。
			if current == nil || len(messages) == 0 {
				return
			}
			// 2. 增量消息映射支持所有角色，复用现有会话持久化入口。
			userMessages.PersistUserMessage(generationcommand.PersistUserMessage{
				SessionID: current.ID, Model: current.Model, Input: messages[len(messages)-1].Text(),
				AppendedMessages: domainmessage.CloneAll(messages), SessionSnapshot: session.Clone(current),
			})
		},
		OnHookError: func(err error) { log.Printf("stop hook failed: %v", err) },
		OnCompactError: func(err error) {
			log.Printf("auto compact failed: %v", err)
		},
		ToolRecords: toolrecordsrepository.Recorder{
			SubmitRecords:      submitRecords,
			Persistence:        configuration.Store,
			IDs:                uuidadapter.Generator{},
			RunAsync:           asyncTasks.Submit,
			RunAsyncForSession: sessionQueue.Submit,
			RunRetryForSession: sessionQueue.SubmitTask,
			OnError: func(err error) {
				log.Printf("save tool execution records failed: %v", err)
			},
		},
	}
	generationPersistence := generationadapter.Persistence{
		Messages: messageWriter,
		Queue:    sessionQueue,
		Async:    asyncTasks,
		OnError: func(err error) {
			log.Print(err)
		},
	}
	assistantGeneration := generationservice.AssistantGenerationService{
		Models:            configuration.Models,
		ModelMetadata:     configuration.Models,
		RouteGroups:       routeGroups,
		Contexts:          contexts,
		Compactor:         compactor,
		AgentRunner:       agentLoop,
		ResponseCommitter: responseCommit,
		Persistence:       generationPersistence,
		OnCompactError: func(err error) {
			log.Printf("auto compact failed: %v", err)
		},
	}
	generationTasks := generationservice.TaskService{
		Sessions:           configuration.Sessions,
		OnMessagesAppended: agentLoop.OnMessagesAppended,
		OnMessagesAccepted: agentLoop.OnMessagesAccepted,
		RequestIDs:         uuidadapter.Generator{},
		Recorders:          taskrecorder.Factory{StoreFactory: configuration.HistoryStoreFactory},
		Generator:          assistantGeneration,
		Runs:               runCommands,
		TurnHooks:          turnHooks,
		OnSaveError: func(err error) {
			log.Printf("save task history checkpoint failed: %v", err)
		},
		OnCloseError: func(err error) {
			log.Printf("close task history recorder failed: %v", err)
		},
		OnRunError: func(err error) {
			log.Printf("record agent run failed: %v", err)
		},
	}

	// 第四组：Plan 状态先更新内存 Session，再通过回调持久化整个会话。
	planRepository := sessionplanstate.NewRepository(configuration.Sessions, func(ctx context.Context, sessionID string, model string) error {
		return sessionPersistence.Save(ctx, sessioncommand.SaveSession{SessionID: sessionID, Model: model})
	})
	if plans, ok := configuration.Store.(repository.SessionPlanStore); ok {
		planRepository.Plans = plans
		planRepository.EnsureSession = func(ctx context.Context, sessionID, model string) error {
			return sessionPersistence.TouchMessages(ctx, nil, sessionID, model, "", time.Now(), false)
		}
	}
	planStates := planserviceapp.StatePersistenceService{Repository: planRepository}
	responseCommit.PlanStates = planStates
	assistantGeneration.ResponseCommitter = responseCommit
	generationTasks.Generator = assistantGeneration

	bootstrap := bootstrapservice.BootstrapService{
		Cache:       currentSession,
		Persistence: sessionPersistence,
	}
	if configuration.Sessions != nil {
		bootstrap.Lifecycle = lifecycle
		bootstrap.State = currentState
	}

	skillCatalog := skillservice.CatalogService{}
	if configuration.Skills != nil {
		skillCatalog.Catalog = configuration.Skills
	}
	events := hookevents.Publisher{
		OnError: func(err error) {
			log.Print(err)
		},
	}
	if configuration.Hooks != nil {
		events.Hooks = configuration.Hooks
	}
	lifecycleUseCase := lifecycleservice.UseCase{
		Lifecycle:    lifecycle,
		Persistence:  sessionPersistence,
		Current:      currentSession,
		SessionQuery: sessionQueries,
		Events:       events,
	}
	settingsUseCase := settingsservice.UseCase{
		Settings:    settings,
		Persistence: sessionPersistence,
		Events:      events,
	}
	planExecution := planservice.ExecutionService{
		Models:           configuration.Models,
		Sessions:         loader,
		Messages:         messageCommands,
		Generation:       generationTasks,
		PlanStates:       planStates,
		UserMessages:     userMessages,
		Events:           events,
		Recovery:         planservice.GenerationRecoveryPlanner{Messages: messageCommands, Generation: generationTasks, UserMessages: userMessages},
		MaxReplans:       1,
		MaxParallelSteps: 3,
		Runs:             runCommands,
		OnRunError: func(err error) {
			log.Printf("record plan run failed: %v", err)
		},
	}

	// ChatService 只拿接口，不知道 Mongo、Redis、LangChainGo 等具体技术实现。
	classifier := service.AutoPlanClassifier(service.ModelAutoPlanClassifier{Models: configuration.Models, Metadata: configuration.Models, RouteGroups: routeGroups})
	if configuration.IntentController != nil {
		classifier = configuration.IntentController
	}
	continuationControl, _ := configuration.Store.(repository.SessionContinuationStore)
	return service.ChatDependencies{
		ContinuationControl: continuationControl,
		FlushPersistence:    sessionQueue.Flush,
		RecordUploadedAsset: uploadedAssetRecorder(configuration, sessionQueue),
		LookupSessionAsset:  lookupSessionAsset,
		AssetFiles:          configuration.AssetFiles,
		BlockSession:        sessionQueue.BlockSession,
		ResumeSession:       sessionQueue.ResumeSession,
		Models:              configuration.Models,
		AutoPlanEnabled:     true,
		AutoPlanClassifier:  classifier,
		IntentController:    configuration.IntentController,
		ModelMetadata:       configuration.Models,

		GenerationTasks: generationTasks,
		TurnInputQueue:  turnInputQueue,
		PlanExecution:   planExecution,
		SessionCompaction: compactionservice.SessionService{
			Sessions:    loader,
			Models:      configuration.Models,
			RouteGroups: routeGroups,
			Compactor:   compactor,
			Contexts:    contextQueries,
		},
		ContextQueries:   contextQueries,
		RetrievalContext: retrievalContext,
		UserMessages:     userMessages,

		SessionLoader:    loader,
		SessionLifecycle: lifecycleUseCase,
		SessionSettings:  settingsUseCase,
		SessionQueries:   sessionQueries,
		MessageQueries:   messageQueries,
		MessageCommands:  messageCommands,
		CurrentState:     currentState,
		SessionBootstrap: bootstrap,

		ImageModels:      configuration.ImageModels,
		ImageModelConfig: configuration.ImageModelConfig,
		RouteGroups:      routeGroups,
		ModelConfig: modelservice.ConfigService{
			Repository:  configuration.Store,
			Registry:    configuration.Models,
			Factory:     configuration.ModelFactory,
			Usage:       modelusage.Checker{Sessions: configuration.Store},
			RouteGroups: routeGroups,
			Default:     configuration.Sessions,
		},
		ModelQueries:    modelservice.QueryService{Catalog: configuration.Models},
		SkillCatalog:    skillCatalog,
		Events:          events,
		AgentRunQueries: runQueries,
		OnPendingTurnError: func(err error) {
			log.Printf("background parent turn failed: %v", err)
		},
	}
}
