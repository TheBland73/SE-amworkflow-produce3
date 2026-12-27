"""统一错误定义与错误体构造。

所有业务异常使用 ApiError 携带错误码、HTTP 状态、可读中文提示与可选 detail，
由路由分发层统一包装为 {"code", "message", "detail", "trace_id"}。
"""

from __future__ import annotations

from typing import Any, Dict, Optional

# 错误码 -> HTTP 状态码（与冻结 spec.md 第 3 节一致）
ERROR_HTTP: Dict[str, int] = {
    "AUTH_USER_NOT_FOUND": 401,
    "AUTH_BAD_PASSWORD": 401,
    "AUTH_TOKEN_INVALID": 401,
    "AUTH_DISABLED": 403,
    "FORBIDDEN": 403,
    "CLASS_NOT_FOUND": 404,
    "CLASS_FULL": 409,
    "ALREADY_ENROLLED": 409,
    "TIME_CONFLICT": 409,
    "CREDIT_LIMIT_EXCEEDED": 409,
    "CONCURRENCY_RETRY_EXHAUSTED": 503,
    "GRADE_OUT_OF_RANGE": 400,
    "GRADE_STATE_ILLEGAL": 409,
    "AMEND_CONFIRM_REQUIRED": 400,
    "AUDIT_WRITE_FAILED": 500,
    "VALIDATION_ERROR": 400,
    "RATE_LIMITED": 429,
    "NOT_FOUND": 404,
    "METHOD_NOT_ALLOWED": 405,
    "INTERNAL_ERROR": 500,
}

# 默认中文提示，调用方可覆盖
DEFAULT_MESSAGES: Dict[str, str] = {
    "AUTH_USER_NOT_FOUND": "账号或密码错误",
    "AUTH_BAD_PASSWORD": "账号或密码错误",
    "AUTH_TOKEN_INVALID": "登录状态无效或已过期，请重新登录",
    "AUTH_DISABLED": "账号已被禁用，请联系管理员",
    "FORBIDDEN": "您无权执行该操作",
    "CLASS_NOT_FOUND": "课程已下架或教学班不存在",
    "CLASS_FULL": "容量已满，可加入候补",
    "ALREADY_ENROLLED": "已选该课程，请勿重复选课",
    "TIME_CONFLICT": "上课时间冲突",
    "CREDIT_LIMIT_EXCEEDED": "已选学分加本次选课将超过学分上限",
    "CONCURRENCY_RETRY_EXHAUSTED": "系统繁忙，请稍后重试",
    "GRADE_OUT_OF_RANGE": "成绩必须为 0-100 的整数",
    "GRADE_STATE_ILLEGAL": "当前成绩状态不允许该操作",
    "AMEND_CONFIRM_REQUIRED": "修改已发布成绩需二次确认并填写原因",
    "AUDIT_WRITE_FAILED": "审计日志写入失败，操作已回滚",
    "VALIDATION_ERROR": "请求参数校验失败",
    "RATE_LIMITED": "请求过于频繁，请稍后重试",
    "NOT_FOUND": "请求的资源不存在",
    "METHOD_NOT_ALLOWED": "请求方法不被允许",
    "INTERNAL_ERROR": "服务器内部错误",
}


class ApiError(Exception):
    """业务异常基类。"""

    def __init__(
        self,
        code: str,
        message: Optional[str] = None,
        detail: Optional[Dict[str, Any]] = None,
        status: Optional[int] = None,
    ) -> None:
        self.code = code
        self.status = status if status is not None else ERROR_HTTP.get(code, 400)
        self.message = message or DEFAULT_MESSAGES.get(code, code)
        self.detail = detail if detail is not None else {}
        super().__init__(self.message)


def error_body(
    code: str,
    message: Optional[str] = None,
    detail: Optional[Dict[str, Any]] = None,
    trace_id: str = "",
) -> Dict[str, Any]:
    """构造统一错误体。"""
    return {
        "code": code,
        "message": message or DEFAULT_MESSAGES.get(code, code),
        "detail": detail if detail is not None else {},
        "trace_id": trace_id,
    }
