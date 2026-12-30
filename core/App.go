package core

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	redis "github.com/redis/go-redis/v9"
	"go.mongodb.org/mongo-driver/v2/mongo"

	adapterthreadpool "myai/core/adapter/async/threadpool"
	adapterredis "myai/core/adapter/cache/redis"
	generationadapter "myai/core/adapter/chat/generation"
	grpcprocessor "myai/core/adapter/documentprocessor/grpc"
	shortlinkssource "myai/core/adapter/documentsource/shortlinks"
	embeddingmemory "myai/core/adapter/embedding/memory"
	openaiembedding "myai/core/adapter/embedding/openaicompatible"
	localexecutor "myai/core/adapter/execution/local"
	shortlinksfiles "myai/core/adapter/files/shortlinks"
	contenthashid "myai/core/adapter/id/contenthash"
	snowflakeid "myai/core/adapter/id/snowflake"
	uuidadapter "myai/core/adapter/id/uuid"
	imagemodeladapter "myai/core/adapter/imagemodel"
	jevclient "myai/core/adapter/intent/jev"
	intentstore "myai/core/adapter/intent/store"
	sqlitefts5 "myai/core/adapter/keywordstore/sqlitefts5"
	"myai/core/adapter/knowledge/knowledgemcp"
	memorydreamadapter "myai/core/adapter/memory/dream"
	memoryextractor "myai/core/adapter/memory/extractor"
	adaptermodel "myai/core/adapter/model/langchaingo"
	minioadapter "myai/core/adapter/objectstorage/minio"
	agentrunmemory "myai/core/adapter/persistence/memory/agentrun"
	imagemodelmemory "myai/core/adapter/persistence/memory/imagemodel"
	aimemory "myai/core/adapter/persistence/memory/memory"
	agentrunmongo "myai/core/adapter/persistence/mongo/agentrun/repository"
	knowledgemongo "myai/core/adapter/persistence/mongo/knowledge/repository"
	memorymongo "myai/core/adapter/persistence/mongo/memory/repository"
	adaptermongo "myai/core/adapter/persistence/mongo/repository"
	subagentmongo "myai/core/adapter/persistence/mongo/subagent/repository"
	outboxjournal "myai/core/adapter/persistence/outbox/journal"
	sqlitehistory "myai/core/adapter/persistence/sqlite/history/repository"
	opensandboxadapter "myai/core/adapter/sandbox/opensandbox"
	memorysession "myai/core/adapter/session/memory"
	subagentchat "myai/core/adapter/subagent/chat"
	subagentevents "myai/core/adapter/subagent/events"
	subagentlocal "myai/core/adapter/subagent/local"
	subagentmemory "myai/core/adapter/subagent/memory"
	subagentregistry "myai/core/adapter/subagent/registry"
	subagentruntime "myai/core/adapter/subagent/runtime"
	subagentsession "myai/core/adapter/subagent/session"
	toolcatalog "myai/core/adapter/tool/catalog"
	milvusadapter "myai/core/adapter/vectorstore/milvus"
	sqlitevec "myai/core/adapter/vectorstore/sqlitevec"
	opensandboxworkspace "myai/core/adapter/workspace/opensandbox"
	workspaceRouter "myai/core/adapter/workspace/router"
	snapshotworkspace "myai/core/adapter/workspace/snapshot"
	agentrunservice "myai/core/application/agentrun/service"
	imagemodelapi "myai/core/application/imagemodel/api"
	imagemodelservice "myai/core/application/imagemodel/service"
	catalogapi "myai/core/application/knowledge/catalog/api"
	catalogservice "myai/core/application/knowledge/catalog/service"
	documentapi "myai/core/application/knowledge/document/api"
	documentservice "myai/core/application/knowledge/document/service"
	embeddingservice "myai/core/application/knowledge/embedding/service"
	indexingapi "myai/core/application/knowledge/indexing/api"
	indexingservice "myai/core/application/knowledge/indexing/service"
	queryapi "myai/core/application/knowledge/query/api"
	queryservice "myai/core/application/knowledge/query/service"
	retrievalapi "myai/core/application/knowledge/retrieval/api"
	retrievalservice "myai/core/application/knowledge/retrieval/service"
	searchapi "myai/core/application/knowledge/search/api"
	searchservice "myai/core/application/knowledge/search/service"
	memorycatalogapi "myai/core/application/memory/catalog/api"
	memorycatalogservice "myai/core/application/memory/catalog/service"
	memorydreamapi "myai/core/application/memory/dream/api"
	memorydreamservice "myai/core/application/memory/dream/service"
	memoryextractionapi "myai/core/application/memory/extraction/api"
	memoryextractioncommand "myai/core/application/memory/extraction/command"
	memoryextractionservice "myai/core/application/memory/extraction/service"
	memoryretrievalapi "myai/core/application/memory/retrieval/api"
	memoryretrievalservice "myai/core/application/memory/retrieval/service"
	modelcommand "myai/core/application/model/command"
	modelservice "myai/core/application/model/service"
	modelrouteapi "myai/core/application/modelroute/api"
	modelrouteservice "myai/core/application/modelroute/service"
	sessionloadservice "myai/core/application/session/load/service"
	sessionpersistenceservice "myai/core/application/session/persistence/service"
	subagentapi "myai/core/application/subagent/api"
	subagentcommand "myai/core/application/subagent/command"
	subagentservice "myai/core/application/subagent/service"
	chatcomposition "myai/core/composition/chat"
	appconfig "myai/core/config"
	domainimagemodel "myai/core/domain/imagemodel"
	domainmemory "myai/core/domain/memory"
	"myai/core/hook"
	"myai/core/infra"
	"myai/core/llm"
	"myai/core/mcp"
	pluginruntime "myai/core/plugin"
	agentrunport "myai/core/port/agentrun"
	cacheport "myai/core/port/cache"
	executionport "myai/core/port/execution"
	filesport "myai/core/port/files"
	historyport "myai/core/port/history"
	imagemodelport "myai/core/port/imagemodel"
	intentport "myai/core/port/intent"
	knowledgeport "myai/core/port/knowledge"
	documentprocessorport "myai/core/port/knowledge/documentprocessor"
	memoryport "myai/core/port/memory"
	modelrouteport "myai/core/port/modelroute"
	persistenceport "myai/core/port/persistence"
	sandboxport "myai/core/port/sandbox"
	subagentport "myai/core/port/subagent"
	workspaceport "myai/core/port/workspace"
	"myai/core/service"
	"myai/core/skill"
	"myai/core/tool"
	"myai/core/tool/local"
	tooldef "myai/core/tool/tool"
	"myai/core/trust"
)

type Application struct {
	// Application 是进程级资源容器，作用类似 Spring Boot 的 ApplicationContext。
	// 它只负责创建和持有基础设施，不承载聊天、Plan 等业务规则。
	threadPool                  *adapterthreadpool.Pool
	properties                  appconfig.Properties
	configPath                  string
	client                      *llm.Client
	sessionMemory               *memorysession.Store
	mongoDb                     *mongo.Client
	redisDb                     *redis.Client
	store                       persistenceport.Store
	agentRunRepository          agentrunport.Repository
	agentRunOwnerID             string
	memoryStore                 memoryport.Store
	imageModelRegistry          *imagemodeladapter.Registry
	imageModelRepository        imagemodelport.Repository
	imageModelConfigService     imagemodelapi.ConfigService
	imageModelFactory           imagemodeladapter.HTTPFactory
	memoryCatalogService        memorycatalogapi.Service
	memoryDreamService          memorydreamapi.Service
	memoryExtractionService     *memoryextractionservice.Service
	memoryRetrievalService      memoryretrievalapi.ContextPreparer
	cache                       cacheport.CurrentSessionCache
	fileService                 filesport.Service
	knowledgeBaseRepository     knowledgeport.KnowledgeBaseRepository
	knowledgeCategoryRepository knowledgeport.KnowledgeCategoryRepository
	documentRepository          knowledgeport.DocumentRepository
	chunkRepository             knowledgeport.ChunkRepository
	profileRepository           knowledgeport.ProfileRepository
	indexingJobRepository       knowledgeport.IndexingJobRepository
	indexingStateRepository     knowledgeport.IndexingStateRepository
	syncChangeRepository        knowledgeport.SyncChangeRepository
	documentObjectStore         knowledgeport.DocumentObjectStore
	documentProcessor           documentprocessorport.DocumentProcessor
	documentProcessorCloser     interface{ Close() error }
	embeddingModelRegistry      knowledgeport.EmbeddingModelRegistry
	embeddingModelResolver      knowledgeport.EmbeddingModelResolver
	vectorStore                 knowledgeport.VectorStore
	vectorStoreCloser           interface{ Close() error }
	localVectorStore            knowledgeport.VectorStore
	localVectorStoreCloser      interface{ Close() error }
	keywordStore                knowledgeport.KeywordStore
	keywordStoreCloser          interface{ Close() error }
	indexingService             indexingapi.Service
	retrievalService            retrievalapi.Service
	knowledgeCatalogService     catalogapi.Service
	knowledgeSearchService      searchapi.Service
	knowledgeQueryService       queryapi.Service
	knowledgeDocumentService    documentapi.Service
	knowledgeService            *service.KnowledgeService
	chatService                 *service.ChatService
	persistenceQueue            *generationadapter.SessionQueue
	outboxJournal               *outboxjournal.Journal
	toolRegister                *tool.RegisterTools
	skillManager                *skill.Manager
	hookManager                 *hook.Manager
	mcpManager                  *mcp.Manager
	mcpManagedStore             *mcp.ManagedStore
	mcpManagedMu                sync.Mutex
	mcpWorkspace                string
	pluginManager               *pluginruntime.Manager
	localCommandExecutor        executionport.CommandExecutor
	isolatedSandboxManager      sandboxport.Manager
	subagentService             subagentapi.Service
	subagentScheduler           *subagentlocal.Scheduler
	subagentRegistry            *subagentmemory.Registry
	subagentEvents              *subagentevents.Bus
	subagentRecoveryCancel      context.CancelFunc
	memoryRecoveryCancel        context.CancelFunc
	memoryRecoveryDone          chan struct{}
	subagentRecoveryDone        <-chan struct{}
	workspaceIsolationManager   workspaceport.Manager
	workspaceCommandRunner      workspaceport.CommandRunner
	workspaceCloser             interface{ Close() error }
	defaultModelID              string
	workspace                   string
}

var (
	instance            *Application
	once                sync.Once
	configuredWorkspace string
)

func SetWorkspace(workspace string) {
	configuredWorkspace = workspace
}

func InitApp() {
	once.Do(func() {
		instance = &Application{workspace: configuredWorkspace}
		// 初始化顺序存在依赖关系：配置和基础设施必须先于工具注册与应用服务装配。
		instance.InitConfig()
		instance.InitFileService()
		instance.InitMongoDb()
		instance.InitRedisDb()
		//这里选取存储模式
		instance.InitStore()
		instance.InitThreadPool()
		instance.InitMemoryStorage()
		instance.InitKnowledgeStorage()
		instance.InitCache()
		//初始化模型信息，有哪些模型可以调用
		instance.InitClient()
		instance.InitImageModels()
		//一次性初始化 4 大记忆相关服务
		instance.InitMemoryServices()
		instance.InitSessionMemory()
		instance.InitSandbox()
		instance.InitWorkspaceIsolation()
		instance.InitSkillManager()
		instance.InitHookManager()
		instance.InitRegister()
		instance.InitMCP()
		instance.InitPlugins()
		instance.InitChatService()
		instance.InitSubagents()
	})
}

func GetApp() *Application {
	if instance == nil {
		panic("call core.InitApp() before core.GetApp()")
	}
	return instance
}

func (app *Application) InitConfig() {
	path, err := (appconfig.ViperLoader{}).ConfigPath()
	if err != nil {
		panic(err)
	}
	properties, err := (appconfig.ViperLoader{ConfigFile: path}).Load(app.workspace)
	if err != nil {
		panic(err)
	}
	if err := properties.ValidateCredentials(); err != nil {
		panic(fmt.Errorf("invalid deployment credentials: %w", err))
	}
	app.properties = properties
	app.configPath = path
}

func (app *Application) InitMongoDb() {
	uri := app.properties.Mongo.URI
	if uri == "" {
		return
	}

	client, err := infra.NewMongoClient(context.Background(), uri)
	if err != nil {
		panic(err)
	}

	app.mongoDb = client
}

func (app *Application) InitRedisDb() {
	properties := app.properties.Redis
	addr := properties.Address
	if addr == "" {
		return
	}

	client, err := infra.NewRedisClient(
		context.Background(),
		addr,
		properties.Password,
		properties.DB,
	)
	if err != nil {
		panic(err)
	}

	app.redisDb = client
}

func (app *Application) InitStore() {
	if app.mongoDb == nil {
		app.agentRunRepository = agentrunmemory.New()
		app.recoverAgentRuns()
		// Mongo 未配置时允许以内存模式启动，持久化相关适配器会保持为空。
		log.Print("agent run memory repository created")
		return
	}

	database := app.properties.Mongo.Database
	if database == "" {
		panic("mongo database not exist")
	}
	app.store = adaptermongo.New(app.mongoDb, database)
	// 1. 初始化会话消息来源唯一索引，保证跨进程写入时同一事件不会重复落库。
	if indexer, ok := app.store.(interface{ EnsureIndexes(context.Context) error }); ok {
		if err := indexer.EnsureIndexes(context.Background()); err != nil {
			panic(fmt.Errorf("init chat message indexes failed: %w", err))
		}
	}
	app.agentRunRepository = agentrunmongo.New(app.mongoDb, database)
}

func (app *Application) recoverAgentRuns() {
	if app.agentRunRepository == nil {
		return
	}
	commands := agentrunservice.CommandService{Repository: app.agentRunRepository, IDs: uuidadapter.Generator{}, OwnerID: app.agentRunOwnerID}
	if err := commands.RecoverRunning(context.Background()); err != nil {
		log.Printf("recover interrupted agent runs failed: %v", err)
	}
}

func (app *Application) InitMemoryStorage() {
	if app.mongoDb == nil {
		//use memory to store
		app.memoryStore = aimemory.New()
		return
	}
	repository := memorymongo.New(app.mongoDb, app.properties.Mongo.Database)
	if err := repository.EnsureIndexes(context.Background()); err != nil {
		panic(fmt.Errorf("init AI memory indexes failed: %w", err))
	}
	app.memoryStore = repository
}

func (app *Application) InitMemoryServices() {
	if app.memoryStore == nil {
		return
	}
	ids := uuidadapter.Generator{}
	//初始化AI记忆存储服务，采用mongo和内存都可以
	app.memoryCatalogService = memorycatalogservice.CatalogService{Store: app.memoryStore, IDs: ids}
	//初始化当前问题相关的历史 AI 经验的服务
	app.memoryRetrievalService = memoryretrievalservice.ContextService{
		Memories: app.memoryStore,
		Usage:    app.memoryCatalogService,
		Scope:    app.defaultMemoryScope(),
		TopK:     4,
		OnUsageError: func(err error) {
			log.Printf("record AI memory use failed: %v", err)
		},
	}
	if app.client == nil {
		return
	}
	//选取记忆服务模型
	extractionModelID := strings.TrimSpace(app.properties.Memory.Extraction.ModelID)
	if extractionModelID == "" {
		extractionModelID = app.defaultModelID
	}
	model := app.client.GetModel(extractionModelID)
	if model == nil {
		log.Printf("AI memory extraction disabled: configured model %q is unavailable", extractionModelID)
	} else if app.agentRunRepository == nil {
		log.Printf("AI memory extraction disabled: agent run repository is unavailable")
	} else {
		//依赖全部就绪，实例化记忆提取服务
		extraction := &memoryextractionservice.Service{
			//  保存候选记忆和提取任务
			Store: app.memoryStore,
			//  读取 Agent 的运行记录和工具调用记录
			Runs: app.agentRunRepository,
			IDs:  ids,
			//	调用大模型，把运行记录总结成候选记忆
			Extractor: memoryextractor.ModelExtractor{
				ModelID:      extractionModelID,
				Model:        model,
				DefaultScope: app.defaultMemoryScope(),
			},
			Async: adapterthreadpool.Executor{Pool: app.threadPool},
			OnError: func(err error) {
				log.Printf("AI memory extraction failed: %v", err)
			},
		}
		app.memoryExtractionService = extraction
		if err := extraction.Recover(context.Background(), memoryextractioncommand.Recover{Limit: 100}); err != nil {
			log.Printf("recover AI memory extraction jobs failed: %v", err)
		}
		recoveryCtx, cancel := context.WithCancel(context.Background())
		app.memoryRecoveryCancel = cancel
		app.memoryRecoveryDone = make(chan struct{})
		go func() { defer close(app.memoryRecoveryDone); extraction.RunRecovery(recoveryCtx) }()
	}

	dreamModelID := strings.TrimSpace(app.properties.Memory.Dream.ModelID)
	if dreamModelID == "" {
		dreamModelID = app.defaultModelID
	}
	dreamModel := app.client.GetModel(dreamModelID)
	if dreamModel == nil {
		log.Printf("AI memory dream disabled: configured model %q is unavailable", dreamModelID)
		return
	}
	app.memoryDreamService = &memorydreamservice.Service{
		Store: app.memoryStore, Catalog: app.memoryCatalogService, IDs: ids,
		Consolidator: memorydreamadapter.ModelConsolidator{Model: dreamModel},
	}
}

func (app *Application) defaultMemoryScope() domainmemory.Scope {
	workspace := strings.TrimSpace(app.workspace)
	if workspace == "" {
		return domainmemory.Scope{Type: domainmemory.ScopeGlobal}
	}
	if absolute, err := filepath.Abs(workspace); err == nil {
		workspace = filepath.Clean(absolute)
	}
	return domainmemory.Scope{Type: domainmemory.ScopeWorkspace, Key: workspace}
}

func (app *Application) InitKnowledgeStorage() {
	for _, server := range app.properties.MCP.Servers {
		if strings.TrimSpace(server.Name) != mcp.KnowledgeServerName || server.Disabled {
			continue
		}
		app.mcpManager = mcp.NewManager(mcp.Config{})
		remote, err := knowledgemcp.New(app.mcpManager, os.Getenv("KNOWLEDGE_MCP_ALLOWED_KB_IDS"), os.Getenv("KNOWLEDGE_MCP_SPACE_ID"))
		if err != nil {
			panic(err)
		}
		app.knowledgeSearchService = remote
		app.knowledgeService = &service.KnowledgeService{Search: remote, Remote: remote}
		return
	}
	embeddingRegistry := embeddingmemory.NewRegistry()
	mapper := appconfig.Mapper{}
	for _, properties := range app.properties.RAG.Embedding.Models {
		info := mapper.EmbeddingModelInfo(properties)
		if !info.Enabled {
			continue
		}
		var provider knowledgeport.EmbeddingProvider
		var err error
		switch info.Provider {
		case "openai", "openai-compatible":
			provider, err = openaiembedding.New(mapper.EmbeddingProviderConfig(properties))
		default:
			err = fmt.Errorf("unsupported embedding provider %q", info.Provider)
		}
		if err != nil {
			panic(fmt.Errorf("init embedding model %q failed: %w", info.ID, err))
		}
		if err := embeddingRegistry.Set(info.ID, provider, info); err != nil {
			panic(fmt.Errorf("register embedding model %q failed: %w", info.ID, err))
		}
	}
	app.embeddingModelRegistry = embeddingRegistry
	app.embeddingModelResolver = embeddingservice.Resolver{Registry: embeddingRegistry}
	if app.properties.RAG.Milvus.Enabled {
		store, err := milvusadapter.New(context.Background(), mapper.MilvusConfig(app.properties.RAG.Milvus))
		if err != nil {
			panic(fmt.Errorf("init Milvus vector store failed: %w", err))
		}
		app.vectorStore = store
		app.vectorStoreCloser = store
	}

	if app.mongoDb != nil {
		database := app.properties.Mongo.Database
		app.knowledgeBaseRepository = knowledgemongo.NewKnowledgeBaseRepository(app.mongoDb, database)
		app.knowledgeCategoryRepository = knowledgemongo.NewKnowledgeCategoryRepository(app.mongoDb, database)
		app.documentRepository = knowledgemongo.NewDocumentRepository(app.mongoDb, database)
		app.chunkRepository = knowledgemongo.NewChunkRepository(app.mongoDb, database)
		app.profileRepository = knowledgemongo.NewProfileRepository(app.mongoDb, database)
		app.indexingJobRepository = knowledgemongo.NewIndexingJobRepository(app.mongoDb, database)
		app.indexingStateRepository = knowledgemongo.NewIndexingStateRepository(app.mongoDb, database)
		app.syncChangeRepository = knowledgemongo.NewSyncChangeRepository(app.mongoDb, database)
	}

	properties := app.properties.RAG.MinIO
	if strings.TrimSpace(properties.Endpoint) != "" {
		store, err := minioadapter.New((appconfig.Mapper{}).MinIOConfig(properties))
		if err != nil {
			panic(fmt.Errorf("init RAG MinIO failed: %w", err))
		}
		if err := store.EnsureBucket(context.Background()); err != nil {
			panic(fmt.Errorf("ensure RAG MinIO bucket failed: %w", err))
		}
		app.documentObjectStore = store
	}

	processorProperties := app.properties.RAG.DocumentProcessor
	if processorProperties.Enabled {
		processor, err := grpcprocessor.New(context.Background(), (appconfig.Mapper{}).DocumentProcessorConfig(processorProperties))
		if err != nil {
			panic(fmt.Errorf("init document processor failed: %w", err))
		}
		app.documentProcessor = processor
		app.documentProcessorCloser = processor
	}

	localProperties := app.properties.RAG.Local
	if localProperties.Enabled {
		keywordPath := localProperties.Path
		if strings.TrimSpace(keywordPath) == "" {
			var err error
			keywordPath, err = sqlitefts5.DefaultPath(app.workspace)
			if err != nil {
				panic(fmt.Errorf("resolve local knowledge database path failed: %w", err))
			}
		}
		keywordStore, err := sqlitefts5.Open(mapper.KeywordStoreConfig(localProperties, keywordPath))
		if err != nil {
			panic(fmt.Errorf("init SQLite FTS5 keyword store failed: %w", err))
		}
		vectorPath := localProperties.VectorPath
		if strings.TrimSpace(vectorPath) == "" {
			vectorPath, err = sqlitevec.PathBeside(keywordPath)
			if err != nil {
				_ = keywordStore.Close()
				panic(fmt.Errorf("resolve local vector database path failed: %w", err))
			}
		}
		vectorStore, err := sqlitevec.Open(mapper.LocalVectorStoreConfig(localProperties, vectorPath))
		if err != nil {
			_ = keywordStore.Close()
			panic(fmt.Errorf("init sqlite-vec vector store failed: %w", err))
		}
		app.keywordStore = keywordStore
		app.keywordStoreCloser = keywordStore
		app.localVectorStore = vectorStore
		app.localVectorStoreCloser = vectorStore
	}

	app.initIndexingService()
	app.initKnowledgeDocumentService()
	app.initRetrievalService()
	app.initKnowledgeCatalogService()
	app.initKnowledgeSearchService()
	app.initKnowledgeQueryService()
	app.initKnowledgeFacade()
}

func (app *Application) initKnowledgeDocumentService() {
	objectCleanup, _ := app.documentObjectStore.(knowledgeport.UncommittedDocumentObjectCleaner)
	if app.indexingService == nil || app.fileService == nil || app.documentObjectStore == nil || objectCleanup == nil || app.knowledgeBaseRepository == nil || app.documentRepository == nil || app.chunkRepository == nil || app.indexingJobRepository == nil || app.indexingStateRepository == nil {
		return
	}
	ids, err := snowflakeid.New(app.properties.RAG.IDNode)
	if err != nil {
		panic(fmt.Errorf("init knowledge document id generator failed: %w", err))
	}
	documents := &documentservice.DocumentService{
		KnowledgeBases: app.knowledgeBaseRepository,
		Documents:      app.documentRepository,
		Chunks:         app.chunkRepository,
		Objects:        app.documentObjectStore,
		ObjectCleanup:  objectCleanup,
		Sources:        shortlinkssource.Source{Client: app.fileService},
		Indexing:       app.indexingService,
		Jobs:           app.indexingJobRepository,
		States:         app.indexingStateRepository,
		IDs:            ids,
		Async:          adapterthreadpool.Executor{Pool: app.threadPool},
		OnAsyncError: func(err error) {
			log.Printf("knowledge indexing background operation failed: %v", err)
		},
	}
	app.knowledgeDocumentService = documents
	if err := documents.RecoverPending(context.Background(), 1000); err != nil {
		log.Printf("recover knowledge indexing jobs failed: %v", err)
	}
}

func (app *Application) initKnowledgeCatalogService() {
	if app.knowledgeCategoryRepository == nil || app.knowledgeBaseRepository == nil {
		return
	}
	ids, err := snowflakeid.New(app.properties.RAG.IDNode)
	if err != nil {
		panic(fmt.Errorf("init knowledge catalog id generator failed: %w", err))
	}
	app.knowledgeCatalogService = catalogservice.CatalogService{
		Categories:     app.knowledgeCategoryRepository,
		KnowledgeBases: app.knowledgeBaseRepository,
		Profiles:       app.profileRepository,
		IDs:            ids,
	}
}

func (app *Application) initKnowledgeSearchService() {
	if app.knowledgeCategoryRepository == nil || app.knowledgeBaseRepository == nil || app.profileRepository == nil || app.retrievalService == nil {
		return
	}
	rrfK := app.properties.RAG.Retrieval.RRFK
	if rrfK == 0 {
		rrfK = 60
	}
	fusion, err := retrievalservice.NewReciprocalRankFusion(rrfK)
	if err != nil {
		panic(fmt.Errorf("init cross-profile knowledge search fusion failed: %w", err))
	}
	app.knowledgeSearchService = searchservice.SearchService{
		Categories:     app.knowledgeCategoryRepository,
		KnowledgeBases: app.knowledgeBaseRepository,
		Profiles:       app.profileRepository,
		Retrieval:      app.retrievalService,
		Fusion:         fusion,
	}
}

func (app *Application) initKnowledgeQueryService() {
	if app.knowledgeBaseRepository == nil || app.documentRepository == nil || app.profileRepository == nil {
		return
	}
	jobs, _ := app.indexingJobRepository.(knowledgeport.IndexingJobQueryRepository)
	profiles, _ := app.profileRepository.(knowledgeport.IndexProfileCatalog)
	app.knowledgeQueryService = queryservice.QueryService{
		KnowledgeBases:     app.knowledgeBaseRepository,
		DocumentRepository: app.documentRepository,
		Jobs:               jobs,
		Profiles:           profiles,
	}
}

func (app *Application) initKnowledgeFacade() {
	if app.knowledgeCatalogService == nil && app.knowledgeQueryService == nil && app.knowledgeSearchService == nil && app.knowledgeDocumentService == nil {
		return
	}
	app.knowledgeService = &service.KnowledgeService{
		Catalog:   app.knowledgeCatalogService,
		Query:     app.knowledgeQueryService,
		Search:    app.knowledgeSearchService,
		Documents: app.knowledgeDocumentService,
	}
}

func (app *Application) initIndexingService() {
	if app.documentRepository == nil || app.profileRepository == nil || app.indexingJobRepository == nil || app.indexingStateRepository == nil || app.chunkRepository == nil || app.documentObjectStore == nil || app.documentProcessor == nil || app.embeddingModelResolver == nil || app.vectorStore == nil || app.keywordStore == nil {
		return
	}
	jobIDs, err := snowflakeid.New(app.properties.RAG.IDNode)
	if err != nil {
		panic(fmt.Errorf("init indexing job id generator failed: %w", err))
	}
	service, err := indexingservice.New(indexingservice.Configuration{
		Documents:  app.documentRepository,
		Profiles:   app.profileRepository,
		Jobs:       app.indexingJobRepository,
		States:     app.indexingStateRepository,
		Chunks:     app.chunkRepository,
		Objects:    app.documentObjectStore,
		Processor:  app.documentProcessor,
		Embeddings: app.embeddingModelResolver,
		Vectors:    app.vectorStore,
		Keywords:   app.keywordStore,
		JobIDs:     jobIDs,
		StableIDs:  contenthashid.Deriver{},
	})
	if err != nil {
		panic(fmt.Errorf("init knowledge indexing service failed: %w", err))
	}
	app.indexingService = service
}

func (app *Application) initRetrievalService() {
	if app.knowledgeBaseRepository == nil || app.documentRepository == nil || app.profileRepository == nil || app.chunkRepository == nil || app.embeddingModelResolver == nil {
		return
	}
	if app.localVectorStore == nil && app.keywordStore == nil && app.vectorStore == nil {
		return
	}
	properties := app.properties.RAG.Retrieval
	service, err := retrievalservice.New(retrievalservice.Configuration{
		KnowledgeBases:      app.knowledgeBaseRepository,
		Documents:           app.documentRepository,
		Profiles:            app.profileRepository,
		Chunks:              app.chunkRepository,
		Embeddings:          app.embeddingModelResolver,
		LocalVectors:        app.localVectorStore,
		LocalKeywords:       app.keywordStore,
		RemoteVectors:       app.vectorStore,
		CandidateMultiplier: properties.CandidateMultiplier,
		MaxCandidates:       properties.MaxCandidates,
		MinLocalResults:     properties.MinLocalResults,
		MinLocalScore:       properties.MinLocalScore,
		RRFK:                properties.RRFK,
		CacheRemoteResults:  properties.CacheRemoteResults,
	})
	if err != nil {
		panic(fmt.Errorf("init knowledge retrieval service failed: %w", err))
	}
	app.retrievalService = service
}

func (app *Application) InitCache() {
	if app.redisDb == nil {
		// Redis 只保存“用户当前会话”等短期状态，不影响核心聊天流程启动。
		return
	}

	app.cache = adapterredis.NewCurrentSessionCache(app.redisDb)
}

func (app *Application) InitFileService() {
	app.fileService = shortlinksfiles.New(func() *mcp.Manager { return app.mcpManager })
}

func (app *Application) GetFileService() filesport.Service {
	return app.fileService
}

func (app *Application) InitThreadPool() {
	properties := app.properties.Thread
	app.threadPool = adapterthreadpool.New(
		properties.Core,
		properties.QueueSize,
	)
}

func (app *Application) InitClient() {
	app.client = llm.NewClient()

	// 启动时先从配置和持久层加载模型，再把具体模型注册进运行时 Registry。
	result, err := (modelservice.BootstrapService{
		//读取 MongoDB 中保存的模型配置
		Repository: app.store,
		//保存的模型配置
		Registry: app.client,
		//协议模型保存
		Factory: adaptermodel.NewFactory(),
	}).Bootstrap(context.Background(), modelcommand.Bootstrap{
		Seed:            (appconfig.Mapper{}).ModelConfig(app.properties.Model),
		FallbackModelID: app.properties.Model.ID,
	})
	if err != nil {
		panic(err)
	}

	app.defaultModelID = result.DefaultModelID
}

func (app *Application) InitImageModels() {
	app.imageModelFactory = imagemodeladapter.NewFactory()
	app.imageModelRegistry = imagemodeladapter.NewRegistry()
	if app.store != nil {
		repository, ok := app.store.(imagemodelport.Repository)
		if !ok {
			panic("Mongo store does not implement image model configuration repository")
		}
		app.imageModelRepository = repository
	} else {
		app.imageModelRepository = imagemodelmemory.NewRepository()
	}
	configs, err := app.imageModelRepository.List(context.Background())
	if err != nil {
		panic(fmt.Errorf("load image model configurations failed: %w", err))
	}
	if len(configs) == 0 {
		for _, seed := range app.properties.ImageGeneration.Models {
			enabled := seed.Enabled == nil || *seed.Enabled
			config := domainimagemodel.Config{ID: seed.ID, Name: seed.Name, Provider: seed.Provider, Protocol: domainimagemodel.Protocol(seed.Protocol), AuthType: domainimagemodel.AuthType(seed.AuthType), BaseURL: seed.BaseURL, APIKey: seed.APIKey, ModelName: seed.Model, Enabled: enabled, IsDefault: seed.IsDefault}
			if config.ID == "" || config.ModelName == "" {
				panic("image_generation model requires id and model")
			}
			if config.Name == "" {
				config.Name = config.ID
			}
			if config.Provider == "" {
				config.Provider = string(config.Protocol)
			}
			if config.AuthType == "" {
				config.AuthType = domainimagemodel.DefaultAuthType(config.Protocol)
			}
			if config.AuthType == domainimagemodel.AuthTypeGoogleADC {
				config.APIKey = ""
			}
			if config.CreatedAt.IsZero() {
				config.CreatedAt = time.Now()
			}
			config.UpdatedAt = config.CreatedAt
			if config.Enabled {
				if _, err := app.imageModelFactory.Build(config); err != nil {
					panic(fmt.Errorf("invalid image_generation model %q: %w", config.ID, err))
				}
			}
			if err := app.imageModelRepository.Save(context.Background(), config); err != nil {
				panic(fmt.Errorf("save image model seed failed: %w", err))
			}
			configs = append(configs, config)
		}
	}
	if err := app.imageModelRegistry.Replace(configs, app.imageModelFactory); err != nil {
		panic(fmt.Errorf("initialize image model registry failed: %w", err))
	}
	app.imageModelConfigService = &imagemodelservice.ConfigService{Repository: app.imageModelRepository, Registry: app.imageModelRegistry, Factory: app.imageModelFactory}
}

func (app *Application) InitSessionMemory() {
	app.sessionMemory = memorysession.NewStore(app.defaultModelID)
}

func (app *Application) InitSandbox() {
	localExecutor, err := localexecutor.New(app.workspace)
	if err != nil {
		panic(fmt.Errorf("init local command executor failed: %w", err))
	}
	app.localCommandExecutor = localExecutor

	provider := strings.ToLower(strings.TrimSpace(app.properties.Sandbox.Provider))
	switch provider {
	case "", "local":
		return
	case "opensandbox":
		manager, err := opensandboxadapter.New((appconfig.Mapper{}).OpenSandboxConfig(app.properties.Sandbox.OpenSandbox))
		if err != nil {
			panic(fmt.Errorf("init OpenSandbox manager failed: %w", err))
		}
		app.isolatedSandboxManager = manager
	default:
		panic(fmt.Errorf("unsupported sandbox provider %q", provider))
	}
}

func (app *Application) HistoryStoreFactory() historyport.StoreFactory {
	return sqlitehistory.Factory{BaseDir: app.properties.WorkspaceHistory.Path}
}

func (app *Application) InitWorkspaceIsolation() {
	//创建快照工作区管理器
	snapshotManager, err := snapshotworkspace.New(app.properties.Subagent.SnapshotRoot, app.HistoryStoreFactory())
	if err != nil {
		panic(fmt.Errorf("init snapshot workspace manager failed: %w", err))
	}
	//创建工作区路由器：
	router := &workspaceRouter.Manager{Snapshot: snapshotManager}
	if app.isolatedSandboxManager != nil {
		openSandboxManager, err := opensandboxworkspace.New(snapshotManager, app.isolatedSandboxManager)
		if err != nil {
			panic(fmt.Errorf("init OpenSandbox workspace manager failed: %w", err))
		}
		router.OpenSandbox = openSandboxManager
		router.Remote = openSandboxManager
	}
	app.workspaceIsolationManager = router
	app.workspaceCommandRunner = router
	app.workspaceCloser = router
}

func (app *Application) InitChatService() {
	if err := app.initPersistenceQueue(); err != nil {
		panic(fmt.Errorf("init pending persistence journal failed: %w", err))
	}
	// Acquire the workspace journal lock before recovering shared AgentRun state.
	app.recoverAgentRuns()
	var intentRepository intentport.Store = intentstore.NewMemory()
	if app.mongoDb != nil {
		mongoStore, err := intentstore.NewMongo(context.Background(), app.mongoDb, app.properties.Mongo.Database)
		if err != nil {
			panic(fmt.Errorf("init intent store failed: %w", err))
		}
		intentRepository = mongoStore
	}
	var routeGroupService modelrouteapi.Service
	if repository, ok := app.store.(modelrouteport.Repository); ok {
		routeGroupService = modelrouteservice.Service{Repository: repository, Models: app.client, Metadata: app.client}
	}
	intentController, err := service.NewIntentController(context.Background(), intentRepository, jevclient.Client{}, service.ModelAutoPlanClassifier{
		Models: app.client, Metadata: app.client, RouteGroups: routeGroupService,
	})
	if err != nil {
		panic(fmt.Errorf("init intent controller failed: %w", err))
	}
	// composition/chat 是显式依赖注入入口，相当于 Spring 的 @Configuration。
	app.chatService = chatcomposition.NewService(chatcomposition.Configuration{
		IntentController:    intentController,
		Models:              app.client,
		ImageModels:         app.imageModelRegistry,
		ImageModelConfig:    app.imageModelConfigService,
		ModelFactory:        adaptermodel.NewFactory(),
		Sessions:            app.sessionMemory,
		Store:               app.store,
		Cache:               app.cache,
		Async:               adapterthreadpool.Executor{Pool: app.threadPool},
		Tools:               app.toolRegister,
		Skills:              app.skillManager,
		Hooks:               app.hookManager,
		DefaultModel:        app.defaultModelID,
		DefaultWorkspace:    app.workspace,
		KnowledgeSearch:     app.knowledgeSearchService,
		AgentRuns:           app.agentRunRepository,
		AgentRunOwnerID:     app.agentRunOwnerID,
		AgentRunObserver:    app.memoryRunObserver(),
		HistoryStoreFactory: app.HistoryStoreFactory(),
		PersistenceQueue:    app.persistenceQueue,
		AssetFiles:          app.fileService,
	})
	if err := app.chatService.Bootstrap(context.Background()); err != nil {
		panic(err)
	}
}

func (app *Application) InitSubagents() {
	registry := subagentmemory.NewRegistry()
	pathRegistry := subagentregistry.New()
	scheduler := subagentlocal.NewScheduler(
		app.properties.Subagent.WorkerCount,
		app.properties.Subagent.QueueSize,
	)

	var definitions subagentport.DefinitionRepository
	var tasks subagentport.TaskRepository
	var runs subagentport.RunRepository
	var taskEvents subagentport.TaskEventRepository
	if app.mongoDb != nil {
		repository := subagentmongo.New(app.mongoDb, app.properties.Mongo.Database)
		if err := repository.EnsureInspectionIndexes(context.Background()); err != nil {
			scheduler.Close()
			panic(fmt.Errorf("init subagent inspection indexes failed: %w", err))
		}
		definitions = repository
		tasks = repository
		runs = repository
		taskEvents = repository
	} else {
		repository := subagentmemory.NewRepository()
		definitions = repository
		tasks = repository
		runs = repository
		taskEvents = repository
	}

	sessionPersistence := sessionpersistenceservice.PersistenceService{
		Sessions:     app.store,
		Memory:       app.sessionMemory,
		DefaultModel: app.defaultModelID,
	}
	parentContinuation := subagentchat.Continuation{Chat: app.chatService}
	applicationService := &subagentservice.Service{
		Definitions:      definitions,
		Registry:         registry,
		Tasks:            tasks,
		EventHistory:     taskEvents.(subagentport.TaskEventHistoryRepository),
		SessionRecords:   app.store,
		Runs:             runs,
		TaskRuns:         tasks.(subagentport.TaskRunRepository),
		ExecutionLease:   tasks.(subagentport.AgentExecutionLeaseStore),
		ExecutionOwnerID: uuidadapter.Generator{}.NewID(),
		MessageOwnerID:   uuidadapter.Generator{}.NewID(),
		AgentMessages:    tasks.(subagentport.AgentMessageRepository),
		AgentPaths:       pathRegistry,
		Runtime:          subagentruntime.New(),
		Models:           app.client,
		Scheduler:        scheduler,
		Sessions: subagentsession.Factory{
			Memory: app.sessionMemory, Persistence: sessionPersistence,
			Loader: sessionloadservice.LoadService{Memory: app.sessionMemory, Sessions: app.store, Messages: app.store},
		},
		Runner:               subagentchat.Runner{Chat: app.chatService},
		ParentContinuation:   parentContinuation,
		ParentNotifier:       parentContinuation,
		IDs:                  uuidadapter.Generator{},
		DefaultWorkspaceRoot: app.workspace,
		OnError: func(err error) {
			log.Printf("subagent background operation failed: %v", err)
		},
	}
	eventBus := subagentevents.NewBus(taskEvents)
	applicationService.Events = eventBus
	applicationService.Workspaces = app.workspaceIsolationManager
	if err := app.chatService.SetPendingInputAcknowledger(subagentservice.AgentMessageAcknowledger{
		// 1. 使用当前应用实例的 owner，确认动作必须经过 durable claim。
		Repository: applicationService.AgentMessages, OwnerID: applicationService.MessageOwnerID,
	}); err != nil {
		scheduler.Close()
		panic(fmt.Errorf("configure subagent message acknowledgements failed: %w", err))
	}
	if _, err := applicationService.Bootstrap(context.Background(), subagentcommand.BootstrapDefinitions{}); err != nil {
		scheduler.Close()
		panic(fmt.Errorf("init subagents failed: %w", err))
	}
	if err := applicationService.RecoverPendingAgentMessages(context.Background()); err != nil {
		log.Printf("recover pending subagent messages failed: %v", err)
	}
	if err := applicationService.RecoverInterruptedTasks(context.Background()); err != nil {
		log.Printf("recover interrupted subagent tasks failed: %v", err)
	}
	if applicationService.Tasks != nil {
		recoveryCtx, cancel := context.WithCancel(context.Background())
		done := make(chan struct{})
		app.subagentRecoveryCancel = cancel
		app.subagentRecoveryDone = done
		go func() {
			defer close(done)
			ticker := time.NewTicker(10 * time.Second)
			defer ticker.Stop()
			for {
				select {
				case <-recoveryCtx.Done():
					return
				case <-ticker.C:
					if err := applicationService.RecoverPendingAgentMessages(recoveryCtx); err != nil && recoveryCtx.Err() == nil {
						log.Printf("recover pending subagent messages failed: %v", err)
					}
					if err := applicationService.RecoverInterruptedTasks(recoveryCtx); err != nil && recoveryCtx.Err() == nil {
						log.Printf("recover interrupted subagent tasks failed: %v", err)
					}
				}
			}
		}()
	}

	app.toolRegister.RegisterSource("subagent", local.NewSubagentTools(applicationService))
	app.subagentRegistry = registry
	app.subagentScheduler = scheduler
	app.subagentService = applicationService
	app.subagentEvents = eventBus
}

func (app *Application) Close() error {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	return app.CloseContext(ctx)
}

func (app *Application) CloseContext(ctx context.Context) error {
	if app == nil {
		return nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	wait := func(done <-chan struct{}) error {
		if done == nil {
			return nil
		}
		select {
		case <-done:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	closeResource := func(name string, close func() error) error {
		done := make(chan error, 1)
		go func() { done <- close() }()
		select {
		case err := <-done:
			if err != nil {
				return fmt.Errorf("close %s: %w", name, err)
			}
			return nil
		case <-ctx.Done():
			return fmt.Errorf("close %s: %w", name, ctx.Err())
		}
	}
	var errs []error
	if app.memoryRecoveryCancel != nil {
		app.memoryRecoveryCancel()
		errs = append(errs, wait(app.memoryRecoveryDone))
	}
	if app.subagentRecoveryCancel != nil {
		app.subagentRecoveryCancel()
		errs = append(errs, wait(app.subagentRecoveryDone))
	}
	if app.subagentScheduler != nil {
		errs = append(errs, app.subagentScheduler.CloseContext(ctx))
	}
	if app.chatService != nil {
		errs = append(errs, app.chatService.Close(ctx))
	}
	if app.threadPool != nil {
		errs = append(errs, app.threadPool.ShutdownContext(ctx))
	}
	if err := errors.Join(errs...); err != nil {
		// Keep dependencies open when producers did not stop or writes did not flush.
		return err
	}
	if app.outboxJournal != nil {
		errs = append(errs, closeResource("persistence journal", app.outboxJournal.Close))
	}
	if closer, ok := app.fileService.(interface{ Close() error }); ok {
		errs = append(errs, closeResource("files", closer.Close))
	}
	if app.pluginManager != nil {
		errs = append(errs, closeResource("plugins", app.pluginManager.Close))
	}
	if app.mcpManager != nil {
		errs = append(errs, closeResource("mcp", app.mcpManager.Close))
	}
	if app.skillManager != nil {
		errs = append(errs, closeResource("skills", app.skillManager.Close))
	}
	if app.workspaceCloser != nil {
		errs = append(errs, closeResource("workspace", app.workspaceCloser.Close))
	}
	if app.documentProcessorCloser != nil {
		errs = append(errs, closeResource("document processor", app.documentProcessorCloser.Close))
	}
	if app.vectorStoreCloser != nil {
		errs = append(errs, closeResource("vector store", app.vectorStoreCloser.Close))
	}
	if app.localVectorStoreCloser != nil {
		errs = append(errs, closeResource("local vector store", app.localVectorStoreCloser.Close))
	}
	if app.keywordStoreCloser != nil {
		errs = append(errs, closeResource("keyword store", app.keywordStoreCloser.Close))
	}
	if app.redisDb != nil {
		errs = append(errs, closeResource("redis", app.redisDb.Close))
	}
	if app.mongoDb != nil {
		errs = append(errs, closeResource("mongo", func() error { return app.mongoDb.Disconnect(ctx) }))
	}
	return errors.Join(errs...)
}

func (app *Application) GetChatService() *service.ChatService {
	return app.chatService
}

// GetToolRegister 暴露工具注册表供外部远程模块（如 onebot）动态挂载专属工具源。
// 1.1 检查 Application 实例是否为空，防止空指针异常；
// 1.2 返回内部持有的 RegisterTools 实例，调用方可通过 RegisterSource("onebot", ...) 注册工具。
func (app *Application) GetToolRegister() *tool.RegisterTools {
	if app == nil {
		return nil
	}
	return app.toolRegister
}

// GetMongoDatabase 暴露当前已连接的 MongoDB 数据库句柄供外部扩展模块（如 onebot_users/onebot_groups）复用。
// 1.1 若未配置 MongoDB（内存模式启动）或数据库名称为空，则返回 nil；
// 1.2 若 MongoDB 已就绪，则返回绑定的 *mongo.Database 实例。
func (app *Application) GetMongoDatabase() *mongo.Database {
	if app == nil || app.mongoDb == nil {
		return nil
	}
	dbName := strings.TrimSpace(app.properties.Mongo.Database)
	if dbName == "" {
		return nil
	}
	return app.mongoDb.Database(dbName)
}

// GetLLMClient 暴露底层 LLM 客户端供扩展组件按模型 ID 获取 ChatModelPort。
// 1.1 校验 Application 是否已初始化；
// 1.2 返回内部持有的 *llm.Client 实例。
func (app *Application) GetLLMClient() *llm.Client {
	if app == nil {
		return nil
	}
	return app.client
}

func (app *Application) GetSandboxManager() sandboxport.Manager {
	return app.isolatedSandboxManager
}

func (app *Application) GetSubagentService() subagentapi.Service {
	return app.subagentService
}

func (app *Application) GetSubagentEvents() *subagentevents.Bus {
	return app.subagentEvents
}

func (app *Application) GetPluginManager() *pluginruntime.Manager {
	return app.pluginManager
}

func (app *Application) GetMCPManager() *mcp.Manager {
	if app == nil {
		return nil
	}
	return app.mcpManager
}

func (app *Application) GetKnowledgeBaseRepository() knowledgeport.KnowledgeBaseRepository {
	return app.knowledgeBaseRepository
}

func (app *Application) GetKnowledgeCategoryRepository() knowledgeport.KnowledgeCategoryRepository {
	return app.knowledgeCategoryRepository
}

func (app *Application) GetDocumentRepository() knowledgeport.DocumentRepository {
	return app.documentRepository
}

func (app *Application) GetChunkRepository() knowledgeport.ChunkRepository {
	return app.chunkRepository
}

func (app *Application) GetProfileRepository() knowledgeport.ProfileRepository {
	return app.profileRepository
}

func (app *Application) GetIndexingJobRepository() knowledgeport.IndexingJobRepository {
	return app.indexingJobRepository
}

func (app *Application) GetSyncChangeRepository() knowledgeport.SyncChangeRepository {
	return app.syncChangeRepository
}

func (app *Application) GetDocumentObjectStore() knowledgeport.DocumentObjectStore {
	return app.documentObjectStore
}

func (app *Application) GetDocumentProcessor() documentprocessorport.DocumentProcessor {
	return app.documentProcessor
}

func (app *Application) GetEmbeddingModelRegistry() knowledgeport.EmbeddingModelRegistry {
	return app.embeddingModelRegistry
}

func (app *Application) GetEmbeddingModelResolver() knowledgeport.EmbeddingModelResolver {
	return app.embeddingModelResolver
}

func (app *Application) GetVectorStore() knowledgeport.VectorStore {
	return app.vectorStore
}

func (app *Application) GetLocalVectorStore() knowledgeport.VectorStore {
	return app.localVectorStore
}

func (app *Application) GetKeywordStore() knowledgeport.KeywordStore {
	return app.keywordStore
}

func (app *Application) GetIndexingService() indexingapi.Service {
	return app.indexingService
}

func (app *Application) GetRetrievalService() retrievalapi.Service {
	return app.retrievalService
}

func (app *Application) GetKnowledgeCatalogService() catalogapi.Service {
	return app.knowledgeCatalogService
}

func (app *Application) GetKnowledgeSearchService() searchapi.Service {
	return app.knowledgeSearchService
}

func (app *Application) GetKnowledgeService() *service.KnowledgeService {
	return app.knowledgeService
}

func (app *Application) GetMemoryCatalogService() memorycatalogapi.Service {
	return app.memoryCatalogService
}

func (app *Application) memoryRunObserver() agentrunport.CompletionObserver {
	if app.memoryExtractionService == nil {
		return nil
	}
	return app.memoryExtractionService
}

func (app *Application) GetMemoryExtractionService() memoryextractionapi.Service {
	if app.memoryExtractionService == nil {
		return nil
	}
	return app.memoryExtractionService
}

func (app *Application) GetImageModelRegistry() imagemodelport.Registry {
	return app.imageModelRegistry
}

func (app *Application) GetMemoryDreamService() memorydreamapi.Service {
	return app.memoryDreamService
}

func (app *Application) InitRegister() *tool.RegisterTools {
	tools := tool.NewRegisterTools()
	// 所有本地工具都在这里集中注册；业务层只通过 ToolCatalog/ToolExecutor 接口使用它们。
	localTools := []tooldef.Tool{
		local.NewListFilesToolWithWorkspace(app.workspace),
		local.NewGetEnvironmentToolWithWorkspace(app.workspace),
		local.NewReadFileToolWithWorkspace(app.workspace),
		local.NewSearchFilesToolWithWorkspace(app.workspace),
		local.NewWriteFileToolWithWorkspaceAndHistory(app.workspace, app.HistoryStoreFactory()),
		local.NewEditFileToolWithWorkspaceAndHistory(app.workspace, app.HistoryStoreFactory()),
		local.NewShellToolWithWorkspaceAndRemote(app.workspace, app.localCommandExecutor, app.workspaceCommandRunner),
		local.NewInstallSkillToolWithWorkspaceRegistryHooksAndSkills(app.workspace, app.skillRoot(), app.skillHubRegistry(), app.hookManager, app.skillManager),
		local.NewAskUserTool(),
	}
	localTools = append(localTools, local.NewReadAssetToolWithFiles(app.fileService, func(ctx context.Context, sessionID, assetID string) (filesport.Asset, error) {
		return app.chatService.LookupSessionAsset(ctx, sessionID, assetID)
	}))
	localTools = append(localTools, local.NewAttachImageToolWithWorkspaceAndFiles(app.workspace, app.fileService, app.chatService))
	localTools = append(localTools, local.NewGenerateImageTool(app.workspace, app.imageModelRegistry, app.fileService, func(ctx context.Context, sessionID, assetID string) (filesport.Asset, error) {
		return app.chatService.LookupSessionAsset(ctx, sessionID, assetID)
	}, app.HistoryStoreFactory(), app.chatService))
	localTools = append(localTools, local.NewShareFileToolWithWorkspaceAndFiles(app.workspace, app.fileService))
	if app.knowledgeService != nil && app.knowledgeService.Remote != nil {
		localTools = append(localTools, local.NewScopedKnowledgeSearchTool(app.knowledgeSearchService))
	} else if app.knowledgeSearchService != nil {
		localTools = append(localTools, local.NewKnowledgeSearchTool(app.knowledgeSearchService))
	}
	if app.memoryRetrievalService != nil {
		localTools = append(localTools, local.NewMemorySearchTool(app.memoryRetrievalService))
	}
	tools.RegisterSource("local", localTools)
	app.toolRegister = tools
	return tools
}

func (app *Application) InitMCP() *mcp.Manager {
	workspace, err := filepath.Abs(app.workspace)
	if err != nil {
		panic("cannot resolve MCP workspace")
	}
	app.mcpWorkspace = workspace
	app.mcpManagedStore, err = mcp.NewManagedStore(workspace)
	if err != nil {
		panic(fmt.Errorf("init managed MCP store failed: %w", err))
	}
	config, err := app.mcpRuntimeConfig(app.properties.MCP)
	if err != nil {
		panic(fmt.Errorf("load managed MCP configuration failed: %w", err))
	}
	if app.mcpManager == nil {
		app.mcpManager = mcp.NewManager(config)
	}
	if len(config.Servers) == 0 {
		return app.mcpManager
	}

	// MCP 工具最终进入同一个工具注册表，因此权限、Hook 和执行记录可复用本地工具链路。
	if err := app.mcpManager.Reload(context.Background(), config, app.toolRegister); err != nil {
		panic(fmt.Errorf("init mcp failed: %w", err))
	}
	return app.mcpManager
}

func (app *Application) MCPServerStatuses() ([]mcp.ServerStatus, error) {
	statuses, _, err := app.MCPCatalogStatuses()
	return statuses, err
}

func (app *Application) MCPCatalogStatuses() ([]mcp.ServerStatus, uint64, error) {
	if app == nil || app.mcpManager == nil {
		return nil, 0, errors.New("mcp manager is not configured")
	}
	statuses, revision := app.mcpManager.CatalogStatuses()
	return statuses, revision, nil
}

func (app *Application) MCPServerDetail(serverName, sessionID, cursor string) (mcp.ServerDetail, error) {
	if app == nil || app.mcpManager == nil {
		return mcp.ServerDetail{}, errors.New("mcp manager is not configured")
	}
	var evaluate func(string, tooldef.Permission) string
	if app.sessionMemory != nil {
		if current := app.sessionMemory.CurrentToolPolicy(sessionID); current != nil {
			evaluate = (toolcatalog.Catalog{}).PolicyForSession(current).Reason
		}
	}
	return app.mcpManager.ServerDetail(serverName, cursor, evaluate)
}

// ReloadMCP rereads MCP settings and atomically replaces the configured
// runtimes. A failed candidate keeps the currently active servers and tools.
func (app *Application) ReloadMCP(ctx context.Context) error {
	if app == nil || app.mcpManager == nil {
		return errors.New("mcp manager is not configured")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	properties, err := (appconfig.ViperLoader{ConfigFile: app.configPath}).LoadMCP()
	if err != nil {
		return err
	}
	config, err := app.mcpRuntimeConfig(properties)
	if err != nil {
		return err
	}
	return app.mcpManager.Reload(ctx, config, app.toolRegister)
}

func (app *Application) mcpRuntimeConfig(properties appconfig.MCPProperties) (mcp.Config, error) {
	config := (appconfig.Mapper{}).MCPConfig(app.mcpWorkspace, properties)
	if app.mcpManagedStore == nil {
		return config, nil
	}
	managed, err := app.mcpManagedStore.List()
	if err != nil {
		return mcp.Config{}, err
	}
	declared := make(map[string]struct{}, len(config.Servers))
	for _, server := range config.Servers {
		declared[server.Name] = struct{}{}
	}
	for _, server := range managed {
		if _, exists := declared[server.Name]; exists {
			return mcp.Config{}, fmt.Errorf("managed MCP name %q conflicts with application configuration", server.Name)
		}
		configServer := server.ServerConfig()
		configServer.Trust = &trust.Policy{Allow: true}
		configServer.TrustWorkspace = app.mcpWorkspace
		config.Servers = append(config.Servers, configServer)
	}
	return config, nil
}

func (app *Application) InitPlugins() *pluginruntime.Manager {
	manager := pluginruntime.NewManager(app.properties.Plugin.Root,
		pluginruntime.WithWorkspace(app.workspace),
		pluginruntime.WithTrustPolicy(trust.NewPolicy()),
	)
	app.pluginManager = manager
	if !app.properties.Plugin.Enabled {
		return manager
	}
	if err := manager.Load(context.Background(), app.toolRegister); err != nil {
		panic(fmt.Errorf("init plugins failed: %w", err))
	}
	return manager
}

func (app *Application) InitSkillManager() *skill.Manager {
	app.skillManager = skill.NewManager(app.skillRoot())
	if err := app.skillManager.StartWatcher(context.Background()); err != nil {
		log.Printf("warning: start skill watcher failed: %v", err)
	}
	return app.skillManager
}

func (app *Application) InitHookManager() *hook.Manager {
	manager, err := hook.NewManager((appconfig.Mapper{}).HookConfig(app.workspace, app.properties.Hooks))
	if err != nil {
		panic(fmt.Errorf("init hooks failed: %w", err))
	}
	app.hookManager = manager
	return app.hookManager
}

func (app *Application) skillRoot() string {
	return app.properties.Skill.Root
}

func (app *Application) skillHubRegistry() string {
	return app.properties.Skill.Registry
}
