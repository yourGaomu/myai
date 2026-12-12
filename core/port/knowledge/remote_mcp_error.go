package knowledge

type RemoteKnowledgeError struct {
	Code string
}

func (e *RemoteKnowledgeError) Error() string {
	if e == nil {
		return "knowledge service is unavailable"
	}
	switch e.Code {
	case "access_denied":
		return "当前用户或会话无权访问该知识库。"
	case "source_unavailable":
		return "引用来源当前不可用，请重新检索。"
	case "tool_forbidden":
		return "知识库凭证尚未开通这项功能。"
	case "rate_limited":
		return "知识库调用过于频繁，请稍后重试。"
	case "response_budget_exceeded":
		return "知识库响应超过凭证预算，请缩小查询范围。"
	case "validation_failed":
		return "知识库请求参数无效。"
	case "search_changed":
		return "知识库内容刚刚更新，请重新检索。"
	case "authentication_failed":
		return "知识库凭证无效或已失效，请检查服务端配置。"
	case "invalid_library_configuration":
		return "知识库配置中的库 ID 或空间 ID 无效。"
	default:
		return "知识库服务暂时不可用，请稍后重试。"
	}
}
