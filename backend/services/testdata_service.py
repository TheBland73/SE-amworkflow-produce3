"""测试数据管理服务：状态查询、初始化与重置。"""

from __future__ import annotations

from typing import Any, Dict

from backend import seed
from backend.db import Database


def status(database: Database) -> Dict[str, Any]:
    """返回种子版本、最近初始化时间、各表行数与初始化日志。"""
    database.init_schema()
    conn = database.connect()
    try:
        meta = seed.read_seed_meta(conn)
        counts = seed.collect_counts(conn)
    finally:
        conn.close()
    return {
        "seed_version": meta["seed_version"],
        "initialized_at": meta["initialized_at"],
        "counts": counts,
        "last_log": meta["last_log"],
    }


def init(database: Database) -> Dict[str, Any]:
    """清空并重放种子数据（保留当前登录会话）。"""
    result = seed.clear_and_seed(database.path, database.seed_path, preserve_sessions=True)
    return {
        "success": True,
        "message": "测试数据初始化完成",
        "seed_version": result["seed_version"],
        "initialized_at": result["initialized_at"],
        "counts": result["counts"],
        "last_log": result["last_log"],
    }


def reset(database: Database) -> Dict[str, Any]:
    """重置测试数据：清空业务表、重放自增序列并重新装载种子。"""
    result = seed.clear_and_seed(database.path, database.seed_path, preserve_sessions=True)
    return {
        "success": True,
        "message": "测试数据已重置",
        "seed_version": result["seed_version"],
        "initialized_at": result["initialized_at"],
        "counts": result["counts"],
        "last_log": result["last_log"],
    }
