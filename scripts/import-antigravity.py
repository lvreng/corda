#!/usr/bin/env python3
"""Corda (铭弦) Zero-Impact Antigravity Full Conversation & Perpetual Memory Importer.

Strict Isolation Guarantee:
  - NEVER writes, mutates, locks, or opens SQLite on any file inside:
      ~/.gemini/antigravity/ (conversations, summaries, annotations, brain, plugin_data)
      ~/.gemini/config/projects/
      ~/.codex/
      ~/.local/share/logos-yaw/
  - Copies all source SQLite databases and files read-only into Corda's isolated
    `data/imports/antigravity/` directory BEFORE opening any SQLite connection.
  - Writes ONLY into Corda's own `data/imports/antigravity/`, `data/prismclaw.db` (WAL),
    and `data/memory/` Markdown mirrors.
  - 100% idempotent: deterministic IDs (`ag_<cid12>`, `mem_agpm_*`, `mem_agart_*`,
    `mem_agdom_*`, `mem_agconv_*`, `sum_ag_*`) allow safe incremental re-runs.
"""

from __future__ import annotations

import argparse
import collections
import datetime
import hashlib
import json
import math
import os
import pathlib
import re
import shutil
import sqlite3
import sys
import tempfile
import urllib.parse
from typing import Any

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------

SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
CORDA_ROOT = SCRIPT_DIR.parent
DATA_DIR = pathlib.Path(os.environ.get("PRISMCLAW_DATA_DIR") or (CORDA_ROOT / "data"))
DB_PATH = DATA_DIR / "prismclaw.db"
MEMORY_MIRROR_DIR = DATA_DIR / "memory"
IMPORT_ROOT = DATA_DIR / "imports" / "antigravity"

HOME = pathlib.Path.home()
SRC_AG_DIR = HOME / ".gemini" / "antigravity"
SRC_CFG_PROJECTS = HOME / ".gemini" / "config" / "projects"
SRC_SYNC_STATE = HOME / ".local" / "share" / "logos-yaw" / "antigravity-desktop-sync" / "state.json"

MAX_MSG_DB_CHARS = 80_000

# ---------------------------------------------------------------------------
# Tokenizer & Secret Redactor (Exact Parity with server/tokenizer.mjs)
# ---------------------------------------------------------------------------

CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+")
ASCII_TOKEN_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_./:-]{0,63}")
CAMEL_SPLIT_RE = re.compile(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])")
SEP_SPLIT_RE = re.compile(r"[_./:\-]+")
CJK_WORD_RE = re.compile(r"[\u4e00-\u9fff]{2,6}")
ASC_WORD_RE = re.compile(r"[A-Za-z][A-Za-z0-9_-]{2,28}")

MAX_INDEX_TOKENS = 4000

REDACT_PATTERNS = [
    (re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----", re.M), "[REDACTED_PRIVATE_KEY]"),
    (re.compile(r"\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}\b"), "[REDACTED_API_KEY]"),
    (re.compile(r"\bAIza[0-9A-Za-z_-]{28,}\b"), "[REDACTED_GOOGLE_KEY]"),
    (re.compile(r"\bgh[pousr]_[A-Za-z0-9]{24,}\b"), "[REDACTED_GITHUB_TOKEN]"),
    (re.compile(r"\bxox[baprs]-[0-9A-Za-z-]{16,}\b"), "[REDACTED_SLACK_TOKEN]"),
    (re.compile(r"\bAKIA[0-9A-Z]{16}\b"), "[REDACTED_AWS_KEY]"),
    (re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b"), "[REDACTED_JWT]"),
    (re.compile(r"\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}\b", re.I), r"\1 [REDACTED_TOKEN]"),
    (re.compile(r"([a-zA-Z][a-zA-Z0-9+.-]*://[^/\s:@]+:)([^/\s@]+)(@)"), r"\1[REDACTED]\3"),
    (re.compile(r"\b(api[_-]?key|access[_-]?token|refresh[_-]?token|secret[_-]?key|client[_-]?secret|password|passwd|csrf[_-]?token|auth[_-]?token)\b(\s*[:=]\s*['\"]?)([^\s'\",;}{]{8,})", re.I), r"\1\2[REDACTED]"),
    (re.compile(r"([?&](?:token|key|api_key|access_token|secret)=)([^&\s'\"]{8,})", re.I), r"\1[REDACTED]"),
]

STOP_WORDS = {
    "the", "and", "for", "that", "this", "with", "from", "are", "was", "have", "has",
    "will", "not", "but", "you", "your", "can", "into", "about", "http", "https",
    "com", "www", "file", "home", "user", "true", "false", "null", "none", "json",
    "我们", "可以", "需要", "进行", "一个", "这个", "以及", "通过", "使用", "实现", "问题", "已经",
    "帮我", "一下", "现在", "如果", "没有", "直接", "继续", "目前", "所有", "因为", "所以", "然后",
}


def redact_secrets(text: str) -> str:
    if not text:
        return ""
    out = str(text)
    for pat, repl in REDACT_PATTERNS:
        out = pat.sub(repl, out)
    return out


def tokenize_for_index(text: str, max_tokens: int = MAX_INDEX_TOKENS) -> str:
    if not text:
        return ""
    s = str(text)
    out: list[str] = []
    for m in ASCII_TOKEN_RE.finditer(s):
        tok = m.group(0).strip("._:/-")
        if not tok:
            continue
        low = tok.lower()
        if len(low) >= 2 or low.isdigit():
            out.append(low)
        for part in SEP_SPLIT_RE.split(tok):
            if not part:
                continue
            for sp in CAMEL_SPLIT_RE.split(part):
                sl = sp.lower()
                if len(sl) >= 2 and sl != low:
                    out.append(sl)
    for m in CJK_RE.finditer(s):
        run = m.group(0)
        n = len(run)
        if n == 1:
            out.append(run)
        else:
            for i in range(n - 1):
                out.append(run[i : i + 2])
    if len(out) > max_tokens:
        half = max_tokens // 2
        return " ".join(out[:half] + out[-half:])
    return " ".join(out)


def estimate_tokens(text: str) -> int:
    if not text:
        return 0
    s = str(text)
    cjk = sum(1 for ch in s if 0x3400 <= ord(ch) <= 0x9FFF)
    non_cjk = len(s) - cjk
    return max(1, math.ceil(cjk * 0.72 + non_cjk / 3.8))


def extract_keywords(text: str, limit: int = 8) -> list[str]:
    if not text:
        return []
    freq: collections.Counter[str] = collections.Counter()
    for w in CJK_WORD_RE.findall(text):
        if w not in STOP_WORDS:
            freq[w] += 1
    for w in ASC_WORD_RE.findall(text):
        lw = w.lower()
        if lw not in STOP_WORDS:
            freq[lw] += 1
    return [k for k, _ in freq.most_common(limit)]


def utc_now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def normalize_iso(ts: str | None, fallback: str) -> str:
    if not ts:
        return fallback
    s = str(ts).strip()
    if not s:
        return fallback
    if s.endswith("+00:00"):
        return s[:-6] + "Z"
    return s


# ---------------------------------------------------------------------------
# Protobuf Wire Decoder (Antigravity Desktop steps & chapter_titles)
# ---------------------------------------------------------------------------

def _decode_varint(buf: bytes, pos: int) -> tuple[int, int]:
    val = 0
    shift = 0
    n = len(buf)
    while pos < n:
        b = buf[pos]
        pos += 1
        val |= (b & 0x7F) << shift
        if not (b & 0x80):
            return val, pos
        shift += 7
        if shift > 70:
            break
    raise ValueError("invalid varint")


def _iter_proto(buf: bytes) -> list[tuple[int, int, Any]]:
    out: list[tuple[int, int, Any]] = []
    pos = 0
    n = len(buf)
    while pos < n:
        tag, pos = _decode_varint(buf, pos)
        fn, wt = tag >> 3, tag & 7
        if wt == 0:
            v, pos = _decode_varint(buf, pos)
            out.append((fn, wt, v))
        elif wt == 2:
            ln, pos = _decode_varint(buf, pos)
            if pos + ln > n:
                break
            out.append((fn, wt, buf[pos : pos + ln]))
            pos += ln
        elif wt == 1:
            if pos + 8 > n:
                break
            out.append((fn, wt, buf[pos : pos + 8]))
            pos += 8
        elif wt == 5:
            if pos + 4 > n:
                break
            out.append((fn, wt, buf[pos : pos + 4]))
            pos += 4
        else:
            break
    return out


def extract_step_ts(meta_bytes: bytes | None) -> str | None:
    if not meta_bytes:
        return None
    try:
        for fn, wt, val in _iter_proto(meta_bytes):
            if fn == 1 and wt == 2:
                for f2, w2, v2 in _iter_proto(val):
                    if f2 == 1 and w2 == 0 and 1_000_000_000 < v2 < 4_100_000_000:
                        return (
                            datetime.datetime.fromtimestamp(v2, tz=datetime.timezone.utc)
                            .replace(microsecond=0)
                            .isoformat()
                            .replace("+00:00", "Z")
                        )
    except Exception:
        pass
    return None


HANDOFF_CTX_RE = re.compile(r"<handoff_context>[\s\S]*?</handoff_context>\s*", re.I)
USER_REQ_RE = re.compile(r"<USER_REQUEST>\s*([\s\S]*?)\s*</USER_REQUEST>")


def clean_user_prompt(raw: str) -> str:
    if not raw:
        return ""
    s = str(raw).replace("\r\n", "\n").replace("\r", "\n")
    m = USER_REQ_RE.search(s)
    if m:
        s = m.group(1)
    s = HANDOFF_CTX_RE.sub("", s)
    return s.strip()


def extract_user_text(payload_bytes: bytes | None) -> str:
    if not payload_bytes:
        return ""
    try:
        for fn, wt, val in _iter_proto(payload_bytes):
            if fn == 19 and wt == 2:
                f2_texts: list[str] = []
                f3_texts: list[str] = []
                for f2, w2, v2 in _iter_proto(val):
                    if f2 == 2 and w2 == 2:
                        s = v2.decode("utf-8", errors="replace").strip()
                        if s:
                            f2_texts.append(s)
                    elif f2 == 3 and w2 == 2:
                        for f3, w3, v3 in _iter_proto(v2):
                            if f3 == 1 and w3 == 2:
                                s = v3.decode("utf-8", errors="replace").strip()
                                if s:
                                    f3_texts.append(s)
                chosen = f2_texts or f3_texts
                if chosen:
                    return clean_user_prompt("\n".join(chosen))
    except Exception:
        pass
    return ""


def extract_agent_text(payload_bytes: bytes | None) -> tuple[str, str]:
    if not payload_bytes:
        return "", ""
    try:
        for fn, wt, val in _iter_proto(payload_bytes):
            if fn == 20 and wt == 2:
                f1, f3, f8 = "", "", ""
                for f2, w2, v2 in _iter_proto(val):
                    if f2 == 1 and w2 == 2:
                        f1 = v2.decode("utf-8", errors="replace").strip()
                    elif f2 == 3 and w2 == 2:
                        f3 = v2.decode("utf-8", errors="replace").strip()
                    elif f2 == 8 and w2 == 2:
                        f8 = v2.decode("utf-8", errors="replace").strip()
                return (f8 or f1), f3
    except Exception:
        pass
    return "", ""


def parse_chapter_titles_pb(pb_path: pathlib.Path) -> list[dict[str, Any]]:
    if not pb_path.is_file():
        return []
    try:
        data = pb_path.read_bytes()
    except OSError:
        return []
    out: list[dict[str, Any]] = []
    try:
        for fn, wt, val in _iter_proto(data):
            if fn == 1 and wt == 2:
                s_step, e_step, title = 0, 0, ""
                for f2, w2, v2 in _iter_proto(val):
                    if f2 == 1 and w2 == 0:
                        s_step = int(v2)
                    elif f2 == 2 and w2 == 0:
                        e_step = int(v2)
                    elif f2 == 3 and w2 == 2:
                        title = v2.decode("utf-8", errors="replace").strip()
                if title:
                    out.append({"start_step": s_step, "end_step": e_step, "title": title})
    except Exception:
        pass
    return out


# ---------------------------------------------------------------------------
# Safe Read-Only Snapshot Copy Helpers (NEVER write/open SQLite on source!)
# ---------------------------------------------------------------------------

def copy_sqlite_bundle_ro(src_db: pathlib.Path, dst_db: pathlib.Path) -> bool:
    """Copy a SQLite DB + optional -wal/-shm purely via read-only file reads."""
    if not src_db.is_file():
        return False
    dst_db.parent.mkdir(parents=True, exist_ok=True)
    for ext in ("", "-wal", "-shm"):
        s = pathlib.Path(str(src_db) + ext)
        d = pathlib.Path(str(dst_db) + ext)
        if s.is_file():
            shutil.copy2(s, d)
        elif d.exists():
            d.unlink()
    return True


def open_copied_sqlite_verified(src_db: pathlib.Path, dst_db: pathlib.Path) -> sqlite3.Connection | None:
    """Copy src_db to dst_db and open dst_db; retry once if a concurrent WAL write tore a frame."""
    for attempt in range(2):
        if not copy_sqlite_bundle_ro(src_db, dst_db):
            return None
        try:
            con = sqlite3.connect(str(dst_db), timeout=5.0)
            con.row_factory = sqlite3.Row
            chk = con.execute("PRAGMA quick_check").fetchone()
            if chk and str(chk[0]).lower() == "ok":
                return con
            con.close()
        except Exception:
            if attempt == 1:
                return None
    return None


# ---------------------------------------------------------------------------
# Domain Categories & Classification Rules
# ---------------------------------------------------------------------------

DOMAIN_CATEGORIES = [
    {
        "slug": "robotics-rl",
        "name": "人形与轮腿强化学习",
        "color": "#06B6D4",
        "icon": "cpu",
        "description": "PM01/T800 人形机器人舞蹈策略、Sim2Real 防震荡、轮腿强化学习与 VLA/Lingbotmap",
        "auto_rules": [
            "T800", "PM01", "强化学习", "PPO", "舞蹈", "MNN", "Nezha", "Jetson",
            "轮腿", "论腿", "Sim2Real", "VLA", "Lingbotmap", "Isaac", "MuJoCo",
            "BT-7274", "Card 21", "celebration", "TVLQR", "CycloneDDS", "小青",
        ],
        "sort_order": 10,
    },
    {
        "slug": "moxa-robot",
        "name": "艾灸机器人与穴位视觉",
        "color": "#F97316",
        "icon": "sparkles",
        "description": "艾灸理疗机器人、人体表面重建/SMPL/DINOv3/YOLO26 穴位视觉识别、协作机械臂与 URDF/控制",
        "auto_rules": [
            "艾灸", "穴位", "SMPL", "DINOv3", "YOLO26", "RealSense", "D455",
            "理疗", "表面重建", "躺姿", "机械臂", "URDF", "CAN", "关节电机",
            "Piper", "协作臂", "moxa", "阻抗控制", "双臂", "lens_dual_arm", "RGBD",
        ],
        "sort_order": 11,
    },
    {
        "slug": "surgical-ai",
        "name": "外科手术视觉评估",
        "color": "#EC4899",
        "icon": "compass",
        "description": "SurgiVision 外科缝合视频评估模型、基准评测与手术视觉技术架构",
        "auto_rules": ["外科", "手术", "缝合", "suturing", "surgivision", "手术评估"],
        "sort_order": 12,
    },
    {
        "slug": "cad-hardware",
        "name": "CAD建模与嵌入式硬件",
        "color": "#10B981",
        "icon": "layers",
        "description": "Text-to-CAD 参数化工业建模、ESP32P4/S3、K230/K210、FOC 电机、PCB/KiCad、TFT 与循迹硬件",
        "auto_rules": [
            "CAD", "text-to-cad", "STEP", "齿轮", "渐开线", "拓扑优化", "ESP32",
            "ESP32P4", "ESP32S3", "K230", "K210", "FOC", "PCB", "KiCad", "tscircuit",
            "TFT", "稳压", "板卡", "Arduino", "铝型材", "循迹", "xunji", "CanMV",
        ],
        "sort_order": 13,
    },
    {
        "slug": "agent-workbench",
        "name": "智能体与工作台开发",
        "color": "#8B5CF6",
        "icon": "network",
        "description": "Corda/PrismClaw、Antigravity、Obsidian Prism、Codex/OpenClaw/Letta/LCM、SuperDesk、Orca、Skills 与 MCP",
        "auto_rules": [
            "Corda", "PrismClaw", "Obsidian Prism", "反重力", "Antigravity", "Codex",
            "OpenClaw", "Letta", "Lossless-Claw", "MCP", "Skill", "Hermes", "Claudecage",
            "Orca", "LOGOS YAW", "SuperDesk", "跨模型", "PhoneBot", "T3Code", "codexhost",
            "claude-code", "agent", "铭弦",
        ],
        "sort_order": 14,
    },
    {
        "slug": "voice-aigc",
        "name": "语音TTS与AIGC创作",
        "color": "#EAB308",
        "icon": "sparkles",
        "description": "GPT-SoVITS/ASR/TTS 语音克隆、交响乐重编、MiniMax H3/LTX2.5 视频生成与音视频制作",
        "auto_rules": [
            "TTS", "ASR", "GPT-SoVITS", "语音", "克隆", "交响乐", "MiniMax", "H3",
            "LTX2.5", "音频", "视频", "MP4", "录屏", "超兽武装", "凡人修仙传",
            "realtime-venus", "AIGC", "OBS", "音乐", "配音", "flac", "wav",
        ],
        "sort_order": 15,
    },
    {
        "slug": "graphics-game",
        "name": "3D场景与游戏引擎",
        "color": "#14B8A6",
        "icon": "layers",
        "description": "WebGL/Three.js 动漫写实雪山场景、Unreal/Unity/Godot、低面数 3D 资产与交互游戏原型",
        "auto_rules": [
            "WebGL", "Unreal", "UE", "Unity", "Godot", "雪山", "暮山", "Alpenglow",
            "3D场景", "竞拍", "游戏", "拼图", "低面数", "Blender", "Three.js",
            "Lanternwood", "Tidewater", "2.5D", "材质", "渲染",
        ],
        "sort_order": 16,
    },
]

# Explicit Antigravity Project Name -> Corda Category Slug (for domain-specific projects)
PROJECT_TO_DOMAIN: dict[str, str] = {
    "T800强化学习": "robotics-rl",
    "论腿机器人": "robotics-rl",
    "VLA": "robotics-rl",
    "艾灸机器人": "moxa-robot",
    "dinov3_workspace": "moxa-robot",
    "lens_dual_arm_description": "moxa-robot",
    "外科手术评估": "surgical-ai",
    "text-to-cad-main": "cad-hardware",
    "ESP32S3-AI": "cad-hardware",
    "TFT屏幕": "cad-hardware",
    "foc-BJ 1": "cad-hardware",
    "铝型材": "cad-hardware",
    "xunji": "cad-hardware",
    "agent": "agent-workbench",
    "SuperDesk": "agent-workbench",
    "claude-code-haha-main": "agent-workbench",
    "TTS": "voice-aigc",
    "凡人修仙传": "voice-aigc",
    "录屏": "voice-aigc",
    "拼图": "graphics-game",
}

GENERIC_PROJECTS = {"outside-of-project", "Cursor", "桌面", "CLI Project", ""}

FUNCTIONAL_RULES: list[tuple[str, list[str]]] = [
    ("ops", [
        "SSH", "DGX", "Spark", "VPN", "VLESS", "Clash", "快柠檬", "硬盘", "挂载",
        "空间", "缓存", "Ubuntu", "Linux", "Windows", "Win11", "重装", "输入法",
        "字库", "ToDesk", "环境配置", "云服务器", "Docker", "部署", "安装", "deb",
        "mac地址", "时区", "翻译插件", "Edge", "Wi-Fi", "网络", "端口", "CUDA",
        "LiCO", "Slurm", "超算", "Colab",
    ]),
    ("design", [
        "Lumine", "UI", "UX", "界面", "前端", "视觉", "动效", "网页", "Website",
        "Design", "主题", "Logo", "图标", "SEESAW", "Astryx", "样式", "CSS",
    ]),
    ("research", [
        "调研", "原理", "对比", "论文", "分类", "Taxonomy", "综述", "介绍",
        "黎曼猜想", "元素周期表", "开源项目", "模型推荐", "基准", "Benchmark", "Rust",
    ]),
    ("planning", [
        "规划", "计划", "周报", "报销", "账单", "毕设", "毕业论文", "thesis",
        "会员权益", "采购", "验收", "规格书", "邮箱", "整理",
    ]),
    ("engineering", [
        "代码", "Python", "脚本", "封装", "Gitee", "Git", "Bug", "修复", "调试",
        "API", "接口", "数据库", "SQLite", "导出", "汉化", "RecipeLab",
    ]),
]


def classify_conversation(
    project_name: str,
    title: str,
    user_preview: str,
    workspace_uris: str,
    artifact_names: list[str],
) -> tuple[str, list[str]]:
    """Classify an Antigravity conversation into Corda's vertical + functional taxonomy."""
    title_low = (title or "").lower()
    hay = f"{title} {user_preview[:1400]} {workspace_uris} {' '.join(artifact_names)}".lower()

    # Special override: website/frontend clones placed inside VLA folder
    if project_name == "VLA" and ("lumine" in title_low or "website" in title_low):
        return "design", ["Lumine", "前端设计", "antigravity-import"]

    # 1. Explicit non-generic Antigravity project folder binding
    if project_name in PROJECT_TO_DOMAIN:
        slug = PROJECT_TO_DOMAIN[project_name]
        kws = extract_keywords(f"{project_name} {title} {user_preview[:400]}", 4)
        return slug, kws

    # 2. Score vertical domain categories first
    best_slug = ""
    best_score = 0
    for cat in DOMAIN_CATEGORIES:
        score = 0
        for kw in cat["auto_rules"]:
            kwl = kw.lower()
            if kwl in title_low:
                score += 6 if len(kwl) >= 3 else 4
            elif kwl in hay:
                score += 3 if len(kwl) >= 3 else 1
        if score > best_score:
            best_score = score
            best_slug = cat["slug"]

    if best_score >= 4:
        kws = extract_keywords(f"{title} {user_preview[:500]}", 4)
        return best_slug, kws

    # 3. Score functional categories
    func_best = "general"
    func_score = 0
    for slug, rules in FUNCTIONAL_RULES:
        score = 0
        for kw in rules:
            kwl = kw.lower()
            if kwl in title_low:
                score += 5 if len(kwl) >= 3 else 3
            elif kwl in hay:
                score += 2 if len(kwl) >= 3 else 1
        if score > func_score:
            func_score = score
            func_best = slug

    if func_score >= 2:
        kws = extract_keywords(f"{title} {user_preview[:500]}", 4)
        return func_best, kws

    return "general", extract_keywords(f"{title} {user_preview[:400]}", 4)


# ---------------------------------------------------------------------------
# Noise & Internal Probe Filtering
# ---------------------------------------------------------------------------

PROBE_PATTERNS = (
    "你是「Corda",
    "你是「PrismClaw",
    "你是 PrismClaw",
    "Reply with exactly",
    "只回复 OK",
    "请只回复一句：连接正常",
    "Answer using only the supplied context",
    "请用 list_dir 查看 ~/.gemini/config/skills",
    "Plan Greeting",
)


def classify_noise_reason(row: dict[str, Any], title: str) -> str | None:
    if row.get("parent_conversation_id") or int(row.get("nesting_depth") or 0) > 0:
        return "internal_subagent"
    steps = int(row.get("step_count") or 0)
    if steps <= 0:
        return "empty_zero_steps"
    prev = str(row.get("preview") or "").strip()
    combined = f"{title} {prev}".strip()
    for pat in PROBE_PATTERNS:
        if pat in combined:
            return "corda_self_or_health_probe"
    if steps <= 4 and combined.lower() in ("", "你好", "hi", "hello", "test", "ok", "pong"):
        return "trivial_ping"
    return None


# ---------------------------------------------------------------------------
# Conversation Message Extraction
# ---------------------------------------------------------------------------

def extract_messages_from_conv_db(
    src_db: pathlib.Path,
    staging_db: pathlib.Path,
    fallback_ts: str,
) -> list[dict[str, Any]]:
    """Copy a single Antigravity conversation DB to staging and decode all user/assistant turns."""
    con = open_copied_sqlite_verified(src_db, staging_db)
    if con is None:
        return []
    messages: list[dict[str, Any]] = []
    try:
        rows = con.execute(
            "SELECT idx, step_type, metadata, step_payload FROM steps WHERE step_type IN (14, 15) ORDER BY idx ASC"
        ).fetchall()
        for r in rows:
            idx = int(r["idx"])
            stype = int(r["step_type"])
            ts = extract_step_ts(r["metadata"]) or fallback_ts
            if stype == 14:
                txt = extract_user_text(r["step_payload"])
                if not txt:
                    continue
                messages.append({
                    "role": "user",
                    "content": txt,
                    "thinking": "",
                    "step_idx": idx,
                    "created_at": ts,
                })
            elif stype == 15:
                txt, thinking = extract_agent_text(r["step_payload"])
                if not txt:
                    continue
                # Avoid consecutive exact duplicates
                if messages and messages[-1]["role"] == "assistant" and messages[-1]["content"] == txt:
                    continue
                messages.append({
                    "role": "assistant",
                    "content": txt,
                    "thinking": thinking,
                    "step_idx": idx,
                    "created_at": ts,
                })
    except Exception:
        pass
    finally:
        con.close()
        for ext in ("", "-wal", "-shm"):
            p = pathlib.Path(str(staging_db) + ext)
            if p.exists():
                try:
                    p.unlink()
                except OSError:
                    pass
    return messages


def extract_messages_from_transcript(transcript_path: pathlib.Path, fallback_ts: str) -> list[dict[str, Any]]:
    if not transcript_path.is_file():
        return []
    messages: list[dict[str, Any]] = []
    try:
        with transcript_path.open("r", encoding="utf-8", errors="replace") as f:
            for line_no, line in enumerate(f, 1):
                line = line.strip()
                if not line.startswith("{"):
                    continue
                try:
                    obj = json.loads(line)
                except Exception:
                    continue
                etype = obj.get("type")
                ts = normalize_iso(obj.get("timestamp") or obj.get("created_at"), fallback_ts)
                if etype == "USER_INPUT":
                    txt = clean_user_prompt(str(obj.get("content") or ""))
                    if txt:
                        messages.append({"role": "user", "content": txt, "thinking": "", "step_idx": line_no, "created_at": ts})
                elif etype == "PLANNER_RESPONSE":
                    txt = str(obj.get("response") or obj.get("content") or "").strip()
                    thinking = str(obj.get("thinking") or "").strip()
                    if txt:
                        messages.append({"role": "assistant", "content": txt, "thinking": thinking, "step_idx": line_no, "created_at": ts})
    except Exception:
        pass
    return messages


def extract_messages_from_fts(sum_con: sqlite3.Connection, cid: str, fallback_ts: str) -> list[dict[str, Any]]:
    messages: list[dict[str, Any]] = []
    try:
        rows = sum_con.execute(
            """
            SELECT chunk_index, chunk_first_step, chunk_last_step, last_step_created_at, user_body, agent_body
            FROM conversations_fts
            WHERE conversation_id = ? AND chunk_index >= 0
            ORDER BY chunk_index ASC
            """,
            (cid,),
        ).fetchall()
        for r in rows:
            ts = normalize_iso(r["last_step_created_at"], fallback_ts)
            ub = clean_user_prompt(str(r["user_body"] or ""))
            ab = str(r["agent_body"] or "").strip()
            if ub:
                messages.append({"role": "user", "content": ub, "thinking": "", "step_idx": int(r["chunk_first_step"] or 0), "created_at": ts})
            if ab:
                messages.append({"role": "assistant", "content": ab, "thinking": "", "step_idx": int(r["chunk_last_step"] or 0), "created_at": ts})
    except Exception:
        pass
    return messages


# ---------------------------------------------------------------------------
# LCM DAG Deterministic Summary Builders (Exact Parity with memory-engine.mjs)
# ---------------------------------------------------------------------------

def build_leaf_summary_draft(msgs: list[dict[str, Any]], thread_title: str) -> dict[str, Any]:
    user_msgs = [m for m in msgs if m["role"] == "user"]
    all_text = "\n".join(m["content"][:1200] for m in msgs)
    kws = extract_keywords(all_text, 7)
    first_user = re.sub(r"\s+", " ", user_msgs[0]["content"]).strip()[:68] if user_msgs else thread_title
    s0, s1 = msgs[0]["seq"], msgs[-1]["seq"]
    title = f"阶段摘要 #{s0}-{s1}：{first_user}"[:120]
    bullets: list[str] = []
    for m in msgs:
        clean = re.sub(r"\s+", " ", redact_secrets(m["content"])).strip()
        if not clean:
            continue
        prefix = "用户需求" if m["role"] == "user" else "执行结论"
        bullets.append(f"- [{prefix} · #{m['seq']}] {clean[:150]}{'…' if len(clean) > 150 else ''}")
    content = "\n".join([
        f"覆盖 {len(msgs)} 条原始不可变消息（seq #{s0}..#{s1}），关键词：{'、'.join(kws) or '综合'}。",
        *bullets[:8],
    ])
    return {"title": title, "content": content, "keywords": kws}


def build_condensed_summary_draft(children: list[dict[str, Any]], next_depth: int) -> dict[str, Any]:
    all_text = "\n".join(f"{c['title']}\n{c['content']}" for c in children)
    kws = extract_keywords(all_text, 8)
    title = f"L{next_depth} 聚合摘要（{len(children)} 个子块 · {' / '.join(kws[:3]) or '阶段整合'}）"[:120]
    bullets = []
    for c in children:
        first_line = (c["content"].split("\n")[0] if c["content"] else "")[:120]
        bullets.append(f"- [{c['id']}] {c['title']} — {first_line}")
    content = "\n".join([
        f"层级 Depth {next_depth} 汇总节点，覆盖 {len(children)} 个下层摘要（关键词：{'、'.join(kws) or '综合'}），支持通过 lcm_expand 逐层无损下钻至全部原始消息。",
        *bullets,
    ])
    return {"title": title, "content": content, "keywords": kws}


def det_id(prefix: str, seed: str, length: int = 12) -> str:
    return f"{prefix}_{hashlib.sha256(seed.encode('utf-8')).hexdigest()[:length]}"


# ---------------------------------------------------------------------------
# Artifact Distillation Helper
# ---------------------------------------------------------------------------

def distill_markdown_artifact(raw_md: str, filename: str, max_chars: int = 2600) -> str:
    cleaned = redact_secrets(raw_md).replace("\r\n", "\n").strip()
    if len(cleaned) <= max_chars:
        return cleaned
    # Keep headings + top overview + key conclusion lines cleanly
    lines = cleaned.splitlines()
    headings = [ln.strip() for ln in lines if ln.lstrip().startswith("#")][:18]
    head_excerpt = cleaned[:1700].rstrip()
    tail_excerpt = cleaned[-500:].lstrip()
    parts = [
        f"【原始文档精华摘录：{filename}（原文共 {len(cleaned)} 字符，完整副本位于 data/imports/antigravity/snapshots/brain_artifacts/）】",
        "",
        "### 目录结构",
        "\n".join(f"- {h.lstrip('#').strip()}" for h in headings[:12]) if headings else "- （无层级标题）",
        "",
        "### 核心正文摘录",
        head_excerpt,
        "",
        "### 文末结论摘录",
        tail_excerpt,
    ]
    return "\n".join(parts)[:max_chars]


# ---------------------------------------------------------------------------
# Markdown Mirror Sync (MEMORY.md + topics/*.md + domains/*.md)
# ---------------------------------------------------------------------------

MEMORY_CATEGORIES_META = [
    ("decision", "核心决策"),
    ("architecture", "系统架构"),
    ("pitfall", "踩坑避雷"),
    ("preference", "用户偏好"),
    ("skill", "复用技能"),
    ("handoff", "阶段交接"),
    ("fact", "长期事实"),
]


def sync_markdown_mirrors(pcon: sqlite3.Connection) -> None:
    (MEMORY_MIRROR_DIR / "topics").mkdir(parents=True, exist_ok=True)
    (MEMORY_MIRROR_DIR / "domains").mkdir(parents=True, exist_ok=True)
    now = utc_now_iso()

    core_blocks = pcon.execute("SELECT * FROM core_memory_blocks ORDER BY rowid ASC").fetchall()
    active_mems = pcon.execute(
        "SELECT * FROM memories WHERE status = 'active' ORDER BY pinned DESC, updated_at DESC"
    ).fetchall()
    cats = pcon.execute("SELECT * FROM categories ORDER BY sort_order ASC, name ASC").fetchall()
    cat_map = {c["slug"]: c["name"] for c in cats}
    all_subs = pcon.execute(
        "SELECT * FROM threads WHERE kind = 'sub' ORDER BY CASE status WHEN 'archived' THEN 1 ELSE 0 END, pinned DESC, last_activity_at DESC"
    ).fetchall()
    hot_subs = [t for t in all_subs if t["status"] != "archived"]
    arch_subs = [t for t in all_subs if t["status"] == "archived"]
    total_msgs = pcon.execute("SELECT COUNT(*) FROM messages").fetchone()[0]
    total_sums = pcon.execute("SELECT COUNT(*) FROM summaries").fetchone()[0]

    lines = [
        "# Corda Shared Memory Index (MEMORY.md)",
        f"> Updated: {now} · Active Memories: {len(active_mems)} · Active Sub-Threads: {len(hot_subs)} · Archived Imported Threads: {len(arch_subs)} · Immutable Messages: {total_msgs} · LCM DAG Nodes: {total_sums}",
        "",
        "## 1. Letta Core Memory Summary",
    ]
    for b in core_blocks:
        first_line = (b["content"] or "").split("\n")[0][:130]
        lines.append(f"- **<{b['block_key']}>** ({b['label']}): {first_line}")

    lines.extend(["", "## 2. Categorized Thread Domain Map (All Imported & Active Threads)"])
    cat_counts: collections.Counter[str] = collections.Counter(t["category"] for t in all_subs)
    for c in cats:
        cnt = cat_counts.get(c["slug"], 0)
        if cnt == 0:
            continue
        hot_cnt = sum(1 for t in hot_subs if t["category"] == c["slug"])
        lines.append(f"- **{c['name']}** (`{c['slug']}`): 共 {cnt} 个对话（活跃/置顶 {hot_cnt} · 归档 {cnt - hot_cnt}）— {c['description']}")

    lines.extend(["", "## 3. Flagship Active Sub-Threads (Top 20)"])
    for t in hot_subs[:20]:
        fs = re.sub(r"\s+", " ", t["fold_summary"] or "")[:95]
        lines.append(
            f"- `{t['id']}` [{cat_map.get(t['category'], t['category'])}/{t['status']}/{t['priority']}] **{t['title']}** ({t['provider']}){(' — ' + fs) if fs else ''}"
        )

    lines.extend(["", "## 4. Categorized Shared Memory Index (Layer 1)"])
    by_cat: dict[str, list[sqlite3.Row]] = collections.defaultdict(list)
    by_dom: dict[str, list[sqlite3.Row]] = collections.defaultdict(list)
    for m in active_mems:
        by_cat[m["category"]].append(m)
        by_dom[m["domain"]].append(m)

    for cat_key, cat_label in MEMORY_CATEGORIES_META:
        items = by_cat.get(cat_key, [])
        if not items:
            continue
        lines.append(f"### {cat_label} (`{cat_key}` · {len(items)} 条)")
        for m in items[:18]:
            tags = json.loads(m["tags_json"] or "[]")
            pin = "📌 " if m["pinned"] else ""
            lines.append(f"- `{m['id']}` {pin}**{m['title']}** [{m['domain']}] ({', '.join(tags[:4])})")
        if len(items) > 18:
            lines.append(f"- *…另有 {len(items) - 18} 条，完整清单见 `topics/{cat_key}.md` 或通过 `lcm_grep` 检索*")

        # Write topics/<cat_key>.md
        tlines = [f"# {cat_label} ({cat_key})", f"> Auto-synced: {now} · Count: {len(items)}", ""]
        for m in items:
            tlines.append(f"## {m['title']}")
            tlines.append(
                f"- ID: `{m['id']}` | Domain: `{m['domain']}` | Source: `{m['source_thread_id'] or 'main'}` | Updated: {m['updated_at']}"
            )
            if m["supersedes_id"]:
                tlines.append(f"- Supersedes: `{m['supersedes_id']}`")
            tlines.extend(["", m["content"], ""])
        (MEMORY_MIRROR_DIR / "topics" / f"{cat_key}.md").write_text("\n".join(tlines), encoding="utf-8")

    # Write per-domain perpetual memory handbooks: data/memory/domains/<domain>.md
    for dom_slug, items in sorted(by_dom.items()):
        dom_name = cat_map.get(dom_slug, dom_slug)
        dom_threads = [t for t in all_subs if t["category"] == dom_slug]
        dlines = [
            f"# 领域永续记忆手册 · {dom_name} (`{dom_slug}`)",
            f"> Auto-synced: {now} · Shared Memories: {len(items)} · Categorized Conversations: {len(dom_threads)}",
            "",
            "## 沉淀记忆条目",
            "",
        ]
        for m in items:
            dlines.append(f"### [{m['category']}] {m['title']} (`{m['id']}`)")
            dlines.append(f"- Source Thread: `{m['source_thread_id'] or 'main'}` | Updated: {m['updated_at']}")
            dlines.extend(["", m["content"], ""])
        if dom_threads:
            dlines.extend(["## 归属该领域的完整对话索引", ""])
            for t in dom_threads:
                dlines.append(f"- `{t['id']}` [{t['status']}] **{t['title']}** (updated: {t['last_activity_at']})")
        safe_slug = re.sub(r"[^a-zA-Z0-9_\u4e00-\u9fff-]+", "_", dom_slug)
        (MEMORY_MIRROR_DIR / "domains" / f"{safe_slug}.md").write_text("\n".join(dlines), encoding="utf-8")

    (MEMORY_MIRROR_DIR / "MEMORY.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


# ---------------------------------------------------------------------------
# Main Zero-Impact Importer Pipeline
# ---------------------------------------------------------------------------

def run_import(dry_run: bool = False) -> dict[str, Any]:
    started_at = datetime.datetime.now(datetime.timezone.utc)
    now_iso = utc_now_iso()

    snap_dir = IMPORT_ROOT / "snapshots"
    raw_conv_dir = IMPORT_ROOT / "raw_conversations"
    staging_dir = IMPORT_ROOT / ".staging_db"

    snap_dir.mkdir(parents=True, exist_ok=True)
    raw_conv_dir.mkdir(parents=True, exist_ok=True)
    staging_dir.mkdir(parents=True, exist_ok=True)

    # 1. Copy all Antigravity metadata files purely read-only into Corda's snapshot dir
    snap_sum_db = snap_dir / "conversation_summaries.db"
    sum_con = open_copied_sqlite_verified(SRC_AG_DIR / "conversation_summaries.db", snap_sum_db)
    if sum_con is None:
        raise RuntimeError(f"无法读取 Antigravity conversation_summaries.db 快照：{SRC_AG_DIR / 'conversation_summaries.db'}")

    # Copy projects/*.json
    proj_snap_dir = snap_dir / "projects"
    proj_snap_dir.mkdir(parents=True, exist_ok=True)
    projects: dict[str, dict[str, Any]] = {}
    if SRC_CFG_PROJECTS.is_dir():
        for pf in sorted(SRC_CFG_PROJECTS.glob("*.json")):
            dst = proj_snap_dir / pf.name
            shutil.copy2(pf, dst)
            try:
                d = json.loads(dst.read_text(encoding="utf-8"))
                pid = str(d.get("id") or pf.stem)
                projects[pid] = d
            except Exception:
                pass

    # Copy moves ledger if present
    moves: dict[str, str] = {}
    src_moves = SRC_AG_DIR / "sidecar_data" / "obsidian-prism" / "project-moves.json"
    if src_moves.is_file():
        dst_moves = snap_dir / "project-moves.json"
        shutil.copy2(src_moves, dst_moves)
        try:
            mv_data = json.loads(dst_moves.read_text(encoding="utf-8")).get("moves") or {}
            moves = {str(k): str(v.get("targetProjectId") or "") for k, v in mv_data.items() if isinstance(v, dict)}
        except Exception:
            pass

    # Copy sync_state.json for origin provenance tagging
    codex_ids: set[str] = set()
    cursor_ids: set[str] = set()
    cli_ids: set[str] = set()
    if SRC_SYNC_STATE.is_file():
        dst_sync = snap_dir / "sync_state.json"
        shutil.copy2(SRC_SYNC_STATE, dst_sync)
        try:
            st = json.loads(dst_sync.read_text(encoding="utf-8"))
            codex_ids = {v["desktopId"] for v in (st.get("codexMirrors") or {}).values() if isinstance(v, dict) and v.get("desktopId")}
            cursor_ids = {v["desktopId"] for v in (st.get("cursorMirrors") or {}).values() if isinstance(v, dict) and v.get("desktopId")}
            cli_ids = {v["desktopId"] for v in (st.get("mirrors") or {}).values() if isinstance(v, dict) and v.get("desktopId")}
        except Exception:
            pass

    # Copy annotations/*.pbtxt
    annot_snap_dir = snap_dir / "annotations"
    annot_snap_dir.mkdir(parents=True, exist_ok=True)
    annot_titles: dict[str, str] = {}
    annot_archived: set[str] = set()
    annot_pinned: set[str] = set()
    src_annot_dir = SRC_AG_DIR / "annotations"
    if src_annot_dir.is_dir():
        for af in src_annot_dir.glob("*.pbtxt"):
            dst = annot_snap_dir / af.name
            shutil.copy2(af, dst)
            txt = dst.read_text(encoding="utf-8", errors="replace")
            m = re.search(r'title:"((?:\\.|[^"\\])*)"', txt)
            if m:
                try:
                    annot_titles[af.stem] = json.loads('"' + m.group(1) + '"')
                except Exception:
                    annot_titles[af.stem] = m.group(1)
            if "archived:true" in txt:
                annot_archived.add(af.stem)
            if "pinned:true" in txt:
                annot_pinned.add(af.stem)

    # Copy top-level brain markdown artifacts (*.md)
    art_snap_dir = snap_dir / "brain_artifacts"
    art_snap_dir.mkdir(parents=True, exist_ok=True)
    brain_artifacts: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    src_brain_dir = SRC_AG_DIR / "brain"
    if src_brain_dir.is_dir():
        for md in sorted(src_brain_dir.glob("*/*.md")):
            if not md.is_file() or md.name.startswith("."):
                continue
            cid = md.parent.name
            dst = art_snap_dir / cid / md.name
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(md, dst)
            raw_text = dst.read_text(encoding="utf-8", errors="replace")
            brain_artifacts[cid].append({
                "name": md.name,
                "snapshot_path": str(dst),
                "size": dst.stat().st_size,
                "content": raw_text,
            })

    # Copy project-memory plugin databases & curated memories
    pm_snap_dir = snap_dir / "project_memory"
    pm_snap_dir.mkdir(parents=True, exist_ok=True)
    curated_pm_items: list[dict[str, Any]] = []
    src_pm_projects = SRC_AG_DIR / "plugin_data" / "project-memory" / "projects"
    if src_pm_projects.is_dir():
        for pdir in sorted(src_pm_projects.iterdir()):
            if not pdir.is_dir():
                continue
            pid = pdir.name
            pname = projects.get(pid, {}).get("name", pid)
            dst_pdir = pm_snap_dir / pid
            dst_pdir.mkdir(parents=True, exist_ok=True)
            for md_file in pdir.glob("*.md"):
                shutil.copy2(md_file, dst_pdir / md_file.name)
            if (pdir / "topics").is_dir():
                (dst_pdir / "topics").mkdir(exist_ok=True)
                for tf in (pdir / "topics").glob("*.md"):
                    shutil.copy2(tf, dst_pdir / "topics" / tf.name)
            src_idx = pdir / "index.sqlite"
            if src_idx.is_file():
                pm_con = open_copied_sqlite_verified(src_idx, dst_pdir / "index.sqlite")
                if pm_con is not None:
                    try:
                        for mr in pm_con.execute("SELECT * FROM memory_items ORDER BY created_at ASC").fetchall():
                            item = dict(mr)
                            item["project_id"] = pid
                            item["project_name"] = pname
                            curated_pm_items.append(item)
                    finally:
                        pm_con.close()

    # 2. Scan all conversations from copied conversation_summaries.db
    all_rows = [
        dict(r)
        for r in sum_con.execute(
            "SELECT * FROM conversation_summaries ORDER BY last_modified_time DESC"
        ).fetchall()
    ]

    # Map internal subagents to their parent conversation
    subagents_by_parent: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    excluded_records: list[dict[str, Any]] = []
    imported_records: list[dict[str, Any]] = []

    for r in all_rows:
        cid = str(r["conversation_id"])
        raw_title = (r.get("title") or annot_titles.get(cid) or "").strip()
        noise = classify_noise_reason(r, raw_title)
        if noise:
            rec = {
                "conversation_id": cid,
                "reason": noise,
                "title": raw_title or str(r.get("preview") or "")[:80],
                "project_id": r.get("project_id") or "",
                "parent_conversation_id": r.get("parent_conversation_id") or "",
                "step_count": int(r.get("step_count") or 0),
                "last_modified_time": r.get("last_modified_time") or "",
            }
            excluded_records.append(rec)
            if noise == "internal_subagent" and r.get("parent_conversation_id"):
                subagents_by_parent[str(r["parent_conversation_id"])].append(rec)
            continue

        pid = moves.get(cid) or str(r.get("project_id") or "outside-of-project")
        proj_obj = projects.get(pid, {})
        pname = str(proj_obj.get("name") or pid)

        if cid in codex_ids:
            origin = "codex_mirror"
        elif cid in cursor_ids:
            origin = "cursor_mirror"
        elif cid in cli_ids:
            origin = "cli_mirror"
        else:
            origin = "native_antigravity"

        lm_ts = normalize_iso(r.get("last_modified_time"), now_iso)
        src_conv_db = SRC_AG_DIR / "conversations" / f"{cid}.db"
        messages: list[dict[str, Any]] = []
        extract_method = "none"

        if src_conv_db.is_file():
            messages = extract_messages_from_conv_db(src_conv_db, staging_dir / f"{cid}.db", lm_ts)
            if messages:
                extract_method = "protobuf_db"

        if not messages:
            tpath = SRC_AG_DIR / "brain" / cid / ".system_generated" / "logs" / "transcript.jsonl"
            messages = extract_messages_from_transcript(tpath, lm_ts)
            if messages:
                extract_method = "transcript_jsonl"

        if not messages:
            messages = extract_messages_from_fts(sum_con, cid, lm_ts)
            if messages:
                extract_method = "conversations_fts"

        if not messages:
            excluded_records.append({
                "conversation_id": cid,
                "reason": "no_extractable_messages",
                "title": raw_title or str(r.get("preview") or "")[:80],
                "project_id": pid,
                "step_count": int(r.get("step_count") or 0),
                "last_modified_time": lm_ts,
            })
            continue

        # Clean title fallback from first user prompt
        first_user_msg = next((m["content"] for m in messages if m["role"] == "user"), "")
        last_asst_msg = next((m["content"] for m in reversed(messages) if m["role"] == "assistant"), "")
        clean_title = raw_title
        if not clean_title or clean_title.lower().startswith("codex ") and len(clean_title) < 16:
            clean_title = re.sub(r"\s+", " ", first_user_msg).strip()[:96] or raw_title or cid[:12]
        clean_title = clean_title.strip()[:136]

        # Extract local working directory if present in project or workspace_uris
        work_dir = ""
        ws_raw = str(r.get("workspace_uris") or "")
        m_uri = re.search(r"file://([^,\"'\s\]]+)", ws_raw)
        if m_uri:
            work_dir = urllib.parse.unquote(m_uri.group(1))
        elif proj_obj:
            res_list = ((proj_obj.get("projectResources") or {}).get("resources") or [])
            for res_it in res_list:
                if isinstance(res_it, dict):
                    u = res_it.get("folderUri") or res_it.get("uri") or ""
                    if isinstance(u, str) and u.startswith("file://"):
                        work_dir = urllib.parse.unquote(u[7:])
                        break

        arts = brain_artifacts.get(cid, [])
        chapters = parse_chapter_titles_pb(SRC_AG_DIR / "chapter_titles" / f"{cid}.pb")
        user_preview = "\n".join([m["content"][:500] for m in messages if m["role"] == "user"][:3])[:1500]
        cat_slug, auto_tags = classify_conversation(
            pname,
            clean_title,
            user_preview,
            f"{ws_raw} {work_dir}",
            [a["name"] for a in arts],
        )

        # Build concise fold_summary from goal + latest conclusion
        goal_snip = re.sub(r"\s+", " ", redact_secrets(first_user_msg)).strip()[:140]
        asst_snip = re.sub(r"\s+", " ", redact_secrets(last_asst_msg)).strip()[:180]
        fold_summary = f"核心目标：{goal_snip}" if goal_snip else clean_title
        if asst_snip and asst_snip != goal_snip:
            fold_summary = f"{fold_summary}｜阶段结论：{asst_snip}"
        fold_summary = fold_summary[:340]

        origin_label = {
            "native_antigravity": "源:Antigravity",
            "cli_mirror": "源:AGY-CLI",
            "codex_mirror": "源:Codex镜像",
            "cursor_mirror": "源:Cursor镜像",
        }[origin]

        tags = []
        for t in ["antigravity-import", origin_label, pname if pname not in GENERIC_PROJECTS else "", *auto_tags]:
            t = str(t or "").strip()
            if t and t not in tags:
                tags.append(t)
        tags = tags[:8]

        created_ts = messages[0]["created_at"] or lm_ts
        updated_ts = messages[-1]["created_at"] or lm_ts

        record = {
            "cid": cid,
            "thread_id": f"ag_{cid.replace('-', '')[:12]}",
            "title": clean_title,
            "goal": (goal_snip or clean_title)[:600],
            "category": cat_slug,
            "origin": origin,
            "origin_label": origin_label,
            "project_id": pid,
            "project_name": pname,
            "working_dir": work_dir or str(HOME),
            "step_count": int(r.get("step_count") or 0),
            "pinned": cid in annot_pinned,
            "ag_archived": cid in annot_archived,
            "extract_method": extract_method,
            "tags": tags,
            "fold_summary": fold_summary,
            "created_at": created_ts,
            "last_activity_at": lm_ts if lm_ts > updated_ts else updated_ts,
            "messages": messages,
            "artifacts": [{"name": a["name"], "snapshot_path": a["snapshot_path"], "size": a["size"]} for a in arts],
            "chapters": chapters,
            "linked_subagents": subagents_by_parent.get(cid, []),
        }
        imported_records.append(record)

    sum_con.close()
    if staging_dir.exists():
        shutil.rmtree(staging_dir, ignore_errors=True)

    # 3. Assign Hot ('done') vs Archive ('archived') status so Sidebar is rich & prompt stays lightweight (<45KB pre-restart!)
    hot_ids: set[str] = set()
    by_cat_recs: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    for rec in imported_records:
        by_cat_recs[rec["category"]].append(rec)
        if rec["origin"] in ("native_antigravity", "cli_mirror") and not rec["ag_archived"]:
            hot_ids.add(rec["thread_id"])
        elif rec["pinned"] and not rec["ag_archived"]:
            hot_ids.add(rec["thread_id"])

    # Guarantee every category has at least top 2 most substantial/recent threads visible immediately
    for slug, recs in by_cat_recs.items():
        cur_hot = [r for r in recs if r["thread_id"] in hot_ids]
        if len(cur_hot) < 2:
            ranked = sorted(recs, key=lambda x: (1 if x["pinned"] else 0, len(x["messages"]), x["last_activity_at"]), reverse=True)
            for cand in ranked:
                if len(cur_hot) >= 2:
                    break
                if cand["thread_id"] not in hot_ids:
                    hot_ids.add(cand["thread_id"])
                    cur_hot.append(cand)

    # Cap total hot threads cleanly around <= 58 so even pre-restart Electron prompt stays well under 128 KiB MAX_ARG_STRLEN
    if len(hot_ids) > 58:
        hot_list = [r for r in imported_records if r["thread_id"] in hot_ids]
        hot_list.sort(
            key=lambda x: (
                2 if x["origin"] in ("native_antigravity", "cli_mirror") else 1,
                1 if x["pinned"] else 0,
                x["last_activity_at"],
            ),
            reverse=True,
        )
        hot_ids = {r["thread_id"] for r in hot_list[:58]}

    for rec in imported_records:
        rec["status"] = "done" if rec["thread_id"] in hot_ids else "archived"
        rec["priority"] = "P0" if rec["pinned"] or rec["step_count"] >= 400 else ("P1" if rec["status"] == "done" else "P2")

    # 4. Write organized Lossless Raw Archives (`raw_conversations/<category>/<cid>.jsonl`) + manifest.json + index
    if not dry_run:
        if raw_conv_dir.exists():
            shutil.rmtree(raw_conv_dir)
        raw_conv_dir.mkdir(parents=True, exist_ok=True)
        for rec in imported_records:
            cdir = raw_conv_dir / rec["category"]
            cdir.mkdir(parents=True, exist_ok=True)
            jpath = cdir / f"{rec['cid']}.jsonl"
            header = {
                "record_type": "conversation_header",
                **{k: v for k, v in rec.items() if k != "messages"},
                "message_count": len(rec["messages"]),
            }
            with jpath.open("w", encoding="utf-8") as jf:
                jf.write(json.dumps(header, ensure_ascii=False) + "\n")
                for seq_i, m in enumerate(rec["messages"], 1):
                    jf.write(json.dumps({"record_type": "message", "seq": seq_i, **m}, ensure_ascii=False) + "\n")

        manifest = {
            "imported_at": now_iso,
            "source_antigravity_dir": str(SRC_AG_DIR),
            "totals": {
                "source_summaries_rows": len(all_rows),
                "imported_conversations": len(imported_records),
                "hot_visible_threads": sum(1 for r in imported_records if r["status"] == "done"),
                "archived_threads": sum(1 for r in imported_records if r["status"] == "archived"),
                "total_messages": sum(len(r["messages"]) for r in imported_records),
                "excluded_records": len(excluded_records),
                "curated_project_memories": len(curated_pm_items),
                "brain_artifacts": sum(len(v) for v in brain_artifacts.values()),
            },
            "by_origin": dict(collections.Counter(r["origin"] for r in imported_records)),
            "by_category": dict(collections.Counter(r["category"] for r in imported_records)),
            "excluded_by_reason": dict(collections.Counter(e["reason"] for e in excluded_records)),
            "conversations": [
                {
                    "cid": r["cid"],
                    "thread_id": r["thread_id"],
                    "title": r["title"],
                    "category": r["category"],
                    "status": r["status"],
                    "origin": r["origin"],
                    "project_name": r["project_name"],
                    "message_count": len(r["messages"]),
                    "step_count": r["step_count"],
                    "pinned": r["pinned"],
                    "last_activity_at": r["last_activity_at"],
                    "raw_jsonl": f"raw_conversations/{r['category']}/{r['cid']}.jsonl",
                }
                for r in imported_records
            ],
            "excluded": excluded_records,
        }
        (IMPORT_ROOT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

        # Write human-readable raw archive index
        idx_lines = [
            "# Antigravity 原始对话零入侵导入总目录",
            f"> 导入时间：{now_iso} · 共扫描 {len(all_rows)} 条源记录 · 成功导入 {len(imported_records)} 条有效对话（共 {manifest['totals']['total_messages']} 条不可变原文消息）· 过滤 {len(excluded_records)} 条内部子代理/探测/空壳",
            "",
            "## 分类分布",
        ]
        cat_name_lookup = {c["slug"]: c["name"] for c in DOMAIN_CATEGORIES}
        cat_name_lookup.update({
            "engineering": "工程开发", "architecture": "架构与方案", "research": "调研与分析",
            "design": "交互与视觉", "ops": "部署与运维", "planning": "规划与协作", "general": "综合事务",
        })
        for slug, cnt in sorted(manifest["by_category"].items(), key=lambda kv: -kv[1]):
            idx_lines.append(f"- **{cat_name_lookup.get(slug, slug)}** (`{slug}`): {cnt} 条")
        idx_lines.extend(["", "## 各分类原始归档明细"])
        for slug, recs in sorted(by_cat_recs.items(), key=lambda kv: -len(kv[1])):
            idx_lines.extend(["", f"### {cat_name_lookup.get(slug, slug)} (`{slug}` · {len(recs)} 条)"])
            for r in recs:
                idx_lines.append(
                    f"- `{r['thread_id']}` [{r['status']}|{r['origin_label']}|{len(r['messages'])}条] **{r['title']}** → `raw_conversations/{slug}/{r['cid']}.jsonl`"
                )
        (IMPORT_ROOT / "raw_archive_index.md").write_text("\n".join(idx_lines) + "\n", encoding="utf-8")

    if dry_run:
        return {
            "dry_run": True,
            "imported_conversations": len(imported_records),
            "total_messages": sum(len(r["messages"]) for r in imported_records),
            "hot_threads": sum(1 for r in imported_records if r["status"] == "done"),
            "archived_threads": sum(1 for r in imported_records if r["status"] == "archived"),
            "by_category": dict(collections.Counter(r["category"] for r in imported_records)),
            "by_origin": dict(collections.Counter(r["origin"] for r in imported_records)),
        }

    # 5. Write into Corda's SQLite WAL database (`data/prismclaw.db`) safely in-place!
    if not DB_PATH.is_file():
        raise RuntimeError(f"Corda 数据库不存在：{DB_PATH}")

    pcon = sqlite3.connect(str(DB_PATH), timeout=20.0)
    pcon.row_factory = sqlite3.Row
    pcon.execute("PRAGMA journal_mode = WAL")
    pcon.execute("PRAGMA synchronous = NORMAL")
    pcon.execute("PRAGMA busy_timeout = 20000")
    pcon.execute("PRAGMA foreign_keys = ON")

    total_msgs_written = 0
    total_leaf_summaries = 0
    total_condensed_summaries = 0
    total_memories_written = 0
    thread_id_by_cid = {r["cid"]: r["thread_id"] for r in imported_records}

    try:
        # 5a. Upsert the 7 vertical domain categories
        with pcon:
            for c in DOMAIN_CATEGORIES:
                pcon.execute(
                    """
                    INSERT INTO categories (slug, name, color, icon, description, auto_rules_json, sort_order)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(slug) DO UPDATE SET
                      name = excluded.name,
                      color = excluded.color,
                      icon = excluded.icon,
                      description = excluded.description,
                      auto_rules_json = excluded.auto_rules_json,
                      sort_order = excluded.sort_order
                    """,
                    (
                        c["slug"], c["name"], c["color"], c["icon"],
                        c["description"], json.dumps(c["auto_rules"], ensure_ascii=False), c["sort_order"],
                    ),
                )

        # Fetch all category display names
        cat_name_map = {r["slug"]: r["name"] for r in pcon.execute("SELECT slug, name FROM categories").fetchall()}

        # 5b. Import every conversation thread + verbatim messages + FTS5 + full LCM DAG pyramid (in batches for WAL friendliness)
        BATCH_SIZE = 25
        for batch_start in range(0, len(imported_records), BATCH_SIZE):
            batch = imported_records[batch_start : batch_start + BATCH_SIZE]
            with pcon:
                for rec in batch:
                    tid = rec["thread_id"]
                    provider = "codex" if rec["origin"] == "codex_mirror" else "antigravity"
                    model_label = {
                        "native_antigravity": "Antigravity (Imported)",
                        "cli_mirror": "Antigravity CLI (Imported)",
                        "codex_mirror": "Codex (Imported via AGY)",
                        "cursor_mirror": "Cursor (Imported via AGY)",
                    }[rec["origin"]]

                    # Idempotent clean replace of this imported thread's FTS & children ONLY (never touches native Corda threads!)
                    pcon.execute("DELETE FROM messages_fts WHERE thread_id = ?", (tid,))
                    pcon.execute("DELETE FROM summaries_fts WHERE thread_id = ?", (tid,))
                    pcon.execute("DELETE FROM summary_parents WHERE parent_summary_id IN (SELECT id FROM summaries WHERE thread_id = ?)", (tid,))
                    pcon.execute("DELETE FROM summary_messages WHERE summary_id IN (SELECT id FROM summaries WHERE thread_id = ?)", (tid,))
                    pcon.execute("DELETE FROM summaries WHERE thread_id = ?", (tid,))
                    pcon.execute("DELETE FROM messages WHERE thread_id = ?", (tid,))

                    pcon.execute(
                        """
                        INSERT INTO threads (
                          id, kind, parent_thread_id, title, goal, category, status, priority,
                          tags_json, provider, model, effort, enabled_skills_json, external_session_id,
                          fold_summary, working_dir, pinned, unread_count,
                          token_in, token_out, token_saved, created_at, updated_at, last_activity_at
                        ) VALUES (?, 'sub', 'main', ?, ?, ?, ?, ?, ?, ?, ?, 'medium', '[]', ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?)
                        ON CONFLICT(id) DO UPDATE SET
                          title = excluded.title,
                          goal = excluded.goal,
                          category = excluded.category,
                          status = excluded.status,
                          priority = excluded.priority,
                          tags_json = excluded.tags_json,
                          provider = excluded.provider,
                          model = excluded.model,
                          external_session_id = excluded.external_session_id,
                          fold_summary = excluded.fold_summary,
                          working_dir = excluded.working_dir,
                          pinned = excluded.pinned,
                          updated_at = excluded.updated_at,
                          last_activity_at = excluded.last_activity_at
                        """,
                        (
                            tid, rec["title"], rec["goal"], rec["category"], rec["status"], rec["priority"],
                            json.dumps(rec["tags"], ensure_ascii=False), provider, model_label,
                            rec["cid"], rec["fold_summary"], rec["working_dir"],
                            1 if rec["pinned"] else 0, rec["created_at"], now_iso, rec["last_activity_at"],
                        ),
                    )

                    # Insert immutable messages + CJK FTS5
                    db_msgs: list[dict[str, Any]] = []
                    for seq_i, m in enumerate(rec["messages"], 1):
                        mid = det_id("msg", f"{tid}:{seq_i}:{m['step_idx']}")
                        raw_body = m["content"]
                        if len(raw_body) > MAX_MSG_DB_CHARS:
                            raw_body = (
                                raw_body[:MAX_MSG_DB_CHARS]
                                + f"\n\n[…原文过长已截断，完整无损内容见 data/imports/antigravity/raw_conversations/{rec['category']}/{rec['cid']}.jsonl]"
                            )
                        thinking = (m.get("thinking") or "")[:16000]
                        toks = estimate_tokens(raw_body)
                        meta = {
                            "imported_from": "antigravity",
                            "origin": rec["origin"],
                            "source_conversation_id": rec["cid"],
                            "step_idx": m["step_idx"],
                        }
                        pcon.execute(
                            """
                            INSERT INTO messages (id, thread_id, seq, role, content, thinking, meta_json, token_estimate, compacted_into_summary_id, created_at)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
                            """,
                            (mid, tid, seq_i, m["role"], raw_body, thinking, json.dumps(meta, ensure_ascii=False), toks, m["created_at"]),
                        )
                        idx_txt = redact_secrets(f"{raw_body[:16000]}\n{rec['title'] if seq_i == 1 else ''}")
                        pcon.execute(
                            "INSERT INTO messages_fts (msg_id, thread_id, role, tokens, raw_preview) VALUES (?, ?, ?, ?, ?)",
                            (mid, tid, m["role"], tokenize_for_index(idx_txt), redact_secrets(raw_body[:260])),
                        )
                        db_msgs.append({
                            "id": mid, "seq": seq_i, "role": m["role"],
                            "content": raw_body, "token_estimate": toks, "created_at": m["created_at"],
                        })
                        total_msgs_written += 1

                    # Build LCM Depth-0 Leaf Summaries (keep tail of 2 if >= 6 msgs so resuming feels natural; else compact whole thread)
                    n_msgs = len(db_msgs)
                    compact_end = n_msgs - 2 if n_msgs >= 6 else n_msgs
                    chunk_size = 6
                    leaf_nodes: list[dict[str, Any]] = []
                    total_saved = 0
                    cursor = 0
                    while cursor < compact_end:
                        end = min(cursor + chunk_size, compact_end)
                        # Avoid tiny trailing 1-msg orphan leaf when chunking
                        if compact_end - end == 1:
                            end = compact_end
                        sl = db_msgs[cursor:end]
                        cursor = end
                        if not sl:
                            break
                        draft = build_leaf_summary_draft(sl, rec["title"])
                        sum_id = det_id("sum", f"{tid}:d0:{sl[0]['seq']}:{sl[-1]['seq']}")
                        safe_title = redact_secrets(draft["title"])[:140]
                        safe_content = redact_secrets(draft["content"])
                        src_tok = sum(x["token_estimate"] for x in sl)
                        sum_tok = estimate_tokens(f"{safe_title}\n{safe_content}")
                        total_saved += max(0, src_tok - sum_tok)
                        kws = draft["keywords"]
                        pcon.execute(
                            """
                            INSERT INTO summaries (
                              id, thread_id, depth, title, content, category, keywords_json,
                              token_estimate, source_token_total, earliest_at, latest_at, child_count, created_at
                            ) VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                            """,
                            (
                                sum_id, tid, safe_title, safe_content, rec["category"],
                                json.dumps(kws, ensure_ascii=False), sum_tok, src_tok,
                                sl[0]["created_at"], sl[-1]["created_at"], len(sl), now_iso,
                            ),
                        )
                        pcon.execute(
                            "INSERT INTO summaries_fts (summary_id, thread_id, depth, tokens) VALUES (?, ?, 0, ?)",
                            (sum_id, tid, tokenize_for_index(f"{safe_title} {safe_content} {' '.join(kws)}")),
                        )
                        for ord_i, mobj in enumerate(sl):
                            pcon.execute(
                                "INSERT OR IGNORE INTO summary_messages (summary_id, message_id, ordinal) VALUES (?, ?, ?)",
                                (sum_id, mobj["id"], ord_i),
                            )
                            pcon.execute(
                                "UPDATE messages SET compacted_into_summary_id = ? WHERE id = ?",
                                (sum_id, mobj["id"]),
                            )
                        leaf_nodes.append({
                            "id": sum_id, "depth": 0, "title": safe_title, "content": safe_content,
                            "token_estimate": sum_tok, "source_token_total": src_tok,
                            "earliest_at": sl[0]["created_at"], "latest_at": sl[-1]["created_at"],
                        })
                        total_leaf_summaries += 1

                    # Build Condensed Higher-Depth DAG Pyramid (Depth 1..3, fanout=3)
                    cur_level = leaf_nodes
                    for next_depth in range(1, 4):
                        if len(cur_level) < 3:
                            break
                        next_level: list[dict[str, Any]] = []
                        pos = 0
                        while pos + 3 <= len(cur_level):
                            grp = cur_level[pos : pos + 3]
                            pos += 3
                            draft = build_condensed_summary_draft(grp, next_depth)
                            sum_id = det_id("sum", f"{tid}:d{next_depth}:{grp[0]['id']}:{grp[-1]['id']}")
                            safe_title = redact_secrets(draft["title"])[:140]
                            safe_content = redact_secrets(draft["content"])
                            sum_tok = estimate_tokens(f"{safe_title}\n{safe_content}")
                            src_tok = sum(c["source_token_total"] for c in grp)
                            kws = draft["keywords"]
                            pcon.execute(
                                """
                                INSERT INTO summaries (
                                  id, thread_id, depth, title, content, category, keywords_json,
                                  token_estimate, source_token_total, earliest_at, latest_at, child_count, created_at
                                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                                """,
                                (
                                    sum_id, tid, next_depth, safe_title, safe_content, rec["category"],
                                    json.dumps(kws, ensure_ascii=False), sum_tok, src_tok,
                                    grp[0]["earliest_at"], grp[-1]["latest_at"], len(grp), now_iso,
                                ),
                            )
                            pcon.execute(
                                "INSERT INTO summaries_fts (summary_id, thread_id, depth, tokens) VALUES (?, ?, ?, ?)",
                                (sum_id, tid, next_depth, tokenize_for_index(f"{safe_title} {safe_content} {' '.join(kws)}")),
                            )
                            for ord_i, child in enumerate(grp):
                                pcon.execute(
                                    "INSERT OR IGNORE INTO summary_parents (parent_summary_id, child_summary_id, ordinal) VALUES (?, ?, ?)",
                                    (sum_id, child["id"], ord_i),
                                )
                            next_level.append({
                                "id": sum_id, "depth": next_depth, "title": safe_title, "content": safe_content,
                                "token_estimate": sum_tok, "source_token_total": src_tok,
                                "earliest_at": grp[0]["earliest_at"], "latest_at": grp[-1]["latest_at"],
                            })
                            total_condensed_summaries += 1
                        cur_level = next_level

                    # Record thread's token_saved & root summary pointer
                    rec["root_summary_id"] = cur_level[-1]["id"] if cur_level else (leaf_nodes[-1]["id"] if leaf_nodes else None)
                    pcon.execute("UPDATE threads SET token_saved = ? WHERE id = ?", (total_saved, tid))

        # 5c. Construct Structured Perpetual Long-Term Shared Memories (Rules 1-4)
        def upsert_mem(
            *,
            mem_id: str,
            category: str,
            domain: str,
            title: str,
            content: str,
            tags: list[str],
            status: str = "active",
            supersedes_id: str | None = None,
            superseded_by_id: str | None = None,
            confidence: float = 0.92,
            pinned: bool = False,
            source_thread_id: str | None = "main",
            source_summary_id: str | None = None,
            created_at: str | None = None,
            updated_at: str | None = None,
        ) -> None:
            nonlocal total_memories_written
            safe_cat = category if category in {"decision", "architecture", "pitfall", "preference", "skill", "handoff", "fact"} else "fact"
            safe_title = redact_secrets(title)[:140]
            safe_content = redact_secrets(content)[:4000]
            safe_tags = [str(t).strip() for t in tags if str(t).strip()][:10]
            c_at = normalize_iso(created_at, now_iso)
            u_at = normalize_iso(updated_at, now_iso)
            pcon.execute(
                """
                INSERT INTO memories (
                  id, category, domain, title, content, tags_json, status,
                  supersedes_id, superseded_by_id, confidence, pinned,
                  source_thread_id, source_message_ids_json, source_summary_id,
                  created_by, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, 'antigravity-importer', ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                  category = excluded.category,
                  domain = excluded.domain,
                  title = excluded.title,
                  content = excluded.content,
                  tags_json = excluded.tags_json,
                  status = excluded.status,
                  supersedes_id = excluded.supersedes_id,
                  superseded_by_id = excluded.superseded_by_id,
                  confidence = excluded.confidence,
                  pinned = excluded.pinned,
                  source_thread_id = excluded.source_thread_id,
                  source_summary_id = excluded.source_summary_id,
                  updated_at = excluded.updated_at
                """,
                (
                    mem_id, safe_cat, domain[:64], safe_title, safe_content,
                    json.dumps(safe_tags, ensure_ascii=False), status,
                    supersedes_id, superseded_by_id, confidence, 1 if pinned else 0,
                    source_thread_id, source_summary_id, c_at, u_at,
                ),
            )
            pcon.execute("DELETE FROM memories_fts WHERE memory_id = ?", (mem_id,))
            pcon.execute(
                "INSERT INTO memories_fts (memory_id, category, domain, status, tokens) VALUES (?, ?, ?, ?, ?)",
                (mem_id, safe_cat, domain[:64], status, tokenize_for_index(f"{safe_title} {safe_content} {' '.join(safe_tags)} {domain}")),
            )
            total_memories_written += 1

        with pcon:
            # Rule 1: Migrate ALL curated Antigravity project-memory items (preserving Graphiti supersede chains!)
            kind_map = {"decision": "decision", "architecture": "architecture", "pitfall": "pitfall", "convention": "decision", "handoff": "handoff", "context": "fact"}
            for pm in curated_pm_items:
                mid = f"mem_agpm_{pm['id']}"
                sup_id = f"mem_agpm_{pm['supersedes_id']}" if pm.get("supersedes_id") else None
                sup_by = f"mem_agpm_{pm['superseded_by']}" if pm.get("superseded_by") else None
                dom = PROJECT_TO_DOMAIN.get(pm["project_name"], "engineering")
                src_cid = str(pm.get("source_conversation_id") or "")
                src_tid = thread_id_by_cid.get(src_cid) or "main"
                tags = json.loads(pm.get("tags_json") or "[]")
                tags = list(dict.fromkeys([*tags, pm["project_name"], "antigravity-project-memory"]))
                is_pin = pm["status"] == "active" and pm["kind"] in ("architecture", "pitfall")
                upsert_mem(
                    mem_id=mid,
                    category=kind_map.get(pm["kind"], "fact"),
                    domain=dom,
                    title=pm["title"],
                    content=pm["content"],
                    tags=tags,
                    status=pm["status"],
                    supersedes_id=sup_id,
                    superseded_by_id=sup_by,
                    confidence=0.98,
                    pinned=is_pin,
                    source_thread_id=src_tid,
                    created_at=pm.get("created_at"),
                    updated_at=pm.get("updated_at"),
                )

            # Rule 2: Distill ALL top-level Antigravity Brain Markdown Artifacts into shared memories
            for cid, art_list in brain_artifacts.items():
                rec = next((r for r in imported_records if r["cid"] == cid), None)
                dom = rec["category"] if rec else "architecture"
                src_tid = rec["thread_id"] if rec else "main"
                for art in art_list:
                    stem = re.sub(r"[^a-zA-Z0-9_-]+", "_", pathlib.Path(art["name"]).stem)[:36]
                    mid = f"mem_agart_{cid[:8]}_{stem}"
                    distilled = distill_markdown_artifact(art["content"], art["name"])
                    mcat = "architecture" if any(k in art["name"].lower() for k in ("arch", "plan", "taxonomy", "design")) else "fact"
                    art_title = f"反重力交付产物：{art['name']}"
                    if rec:
                        art_title = f"{rec['title'][:52]} · 产物 {art['name']}"
                    upsert_mem(
                        mem_id=mid,
                        category=mcat,
                        domain=dom,
                        title=art_title,
                        content=distilled,
                        tags=["brain-artifact", art["name"], dom, "antigravity-import"],
                        confidence=0.95,
                        pinned=art["name"] in ("surgivision_technical_architecture.md", "ai_model_taxonomy.md", "waist_upgrade_comparison.md"),
                        source_thread_id=src_tid,
                        source_summary_id=rec.get("root_summary_id") if rec else None,
                        updated_at=rec["last_activity_at"] if rec else now_iso,
                    )

            # Rule 3: Build Domain-Level Perpetual Knowledge Maps (1 per domain category with imported history)
            for slug, recs in sorted(by_cat_recs.items(), key=lambda kv: -len(kv[1])):
                dom_name = cat_name_map.get(slug, slug)
                sorted_recs = sorted(recs, key=lambda x: (1 if x["pinned"] else 0, x["step_count"], x["last_activity_at"]), reverse=True)
                projs = sorted({r["project_name"] for r in recs if r["project_name"] not in GENERIC_PROJECTS})
                wdirs = sorted({r["working_dir"] for r in recs if r["working_dir"] and r["working_dir"] != str(HOME)})[:6]
                total_m = sum(len(r["messages"]) for r in recs)
                orig_cnt = collections.Counter(r["origin_label"] for r in recs)
                orig_str = " / ".join(f"{k}:{v}" for k, v in orig_cnt.most_common())

                top_lines = []
                for tr in sorted_recs[:10]:
                    top_lines.append(f"- `{tr['thread_id']}` **{tr['title'][:64]}** ({len(tr['messages'])}条 · {tr['last_activity_at'][:10]}) — {tr['fold_summary'][:110]}")

                dom_content = "\n".join([
                    f"### 领域永续记忆总览：{dom_name} (`{slug}`)",
                    f"- **收录规模**：共 {len(recs)} 个历史对话 / {total_m} 条不可变原始消息（{orig_str}）",
                    f"- **关联 Antigravity 项目**：{', '.join(projs) if projs else '跨项目主题聚合'}",
                    f"- **关键本地工作目录**：{', '.join(f'`{w}`' for w in wdirs) if wdirs else '多目录'}",
                    f"- **无损溯源方法**：使用 `lcm_grep` 按关键词检索，或使用 `read_thread_context(category='{slug}')` / `lcm_expand` 还原任意原文。",
                    "",
                    "### 核心代表对话索引（按深度与置顶排序）",
                    *top_lines,
                ])
                is_vert = any(c["slug"] == slug for c in DOMAIN_CATEGORIES)
                upsert_mem(
                    mem_id=f"mem_agdom_{slug}",
                    category="architecture" if is_vert else "fact",
                    domain=slug,
                    title=f"领域永续基线 · {dom_name}（{len(recs)} 对话 / {total_m} 条原文）",
                    content=dom_content,
                    tags=[dom_name, slug, "永续基线", "antigravity-import", *projs[:3]],
                    confidence=0.96,
                    pinned=is_vert,
                    source_thread_id=sorted_recs[0]["thread_id"],
                    source_summary_id=sorted_recs[0].get("root_summary_id"),
                    updated_at=sorted_recs[0]["last_activity_at"],
                )

            # Rule 4: Distill Flagship High-Depth / Pinned Conversations into Handoff / Fact Memories
            already_covered_cids = {pm.get("source_conversation_id") for pm in curated_pm_items if pm.get("source_conversation_id")}
            flagships = [
                r for r in imported_records
                if (r["pinned"] or r["origin"] in ("native_antigravity", "cli_mirror") and len(r["messages"]) >= 6 or len(r["messages"]) >= 24 or r["step_count"] >= 90)
                and r["cid"] not in already_covered_cids
            ]
            flagships.sort(key=lambda x: (1 if x["pinned"] else 0, len(x["messages"]), x["step_count"]), reverse=True)
            for rec in flagships[:48]:
                u_turns = [m["content"] for m in rec["messages"] if m["role"] == "user"]
                a_turns = [m["content"] for m in rec["messages"] if m["role"] == "assistant"]
                first_u = re.sub(r"\s+", " ", redact_secrets(u_turns[0])).strip()[:260] if u_turns else ""
                last_u = re.sub(r"\s+", " ", redact_secrets(u_turns[-1])).strip()[:220] if len(u_turns) > 1 else ""
                last_a = re.sub(r"\s+", " ", redact_secrets(a_turns[-1])).strip()[:700] if a_turns else ""
                chap_txt = " → ".join(c["title"] for c in rec["chapters"][:6]) if rec["chapters"] else ""
                body_parts = [
                    f"- **来源对话**：`{rec['thread_id']}`（Antigravity ID `{rec['cid']}` · {rec['origin_label']} · 项目 `{rec['project_name']}`）",
                    f"- **时间跨度**：{rec['created_at'][:10]} → {rec['last_activity_at'][:10]}（{len(rec['messages'])} 条对话消息 / {rec['step_count']} 步）",
                    f"- **工作目录**：`{rec['working_dir']}`",
                ]
                if chap_txt:
                    body_parts.append(f"- **章节脉络**：{chap_txt}")
                if first_u:
                    body_parts.append(f"- **初始目标**：{first_u}")
                if last_u and last_u != first_u:
                    body_parts.append(f"- **最新聚焦**：{last_u}")
                if last_a:
                    body_parts.append(f"- **最新关键结论**：{last_a}")
                if rec.get("root_summary_id"):
                    body_parts.append(f"- **无损回溯节点**：`lcm_expand('{rec['root_summary_id']}')`")
                upsert_mem(
                    mem_id=f"mem_agconv_{rec['cid'].replace('-', '')[:12]}",
                    category="handoff",
                    domain=rec["category"],
                    title=f"历史沉淀 · {rec['title'][:72]}",
                    content="\n".join(body_parts),
                    tags=[*rec["tags"][:5], "历史沉淀"],
                    confidence=0.9,
                    pinned=False,
                    source_thread_id=rec["thread_id"],
                    source_summary_id=rec.get("root_summary_id"),
                    created_at=rec["created_at"],
                    updated_at=rec["last_activity_at"],
                )

            # 5d. Enrich Letta Core Memory Blocks
            # 1) Update `human` profile
            human_content = "\n".join([
                "- 偏好中文沟通，注重工程落地、高信息密度、透明可溯源与绝对数据安全（零入侵已有 Antigravity / Codex 对话）。",
                "- 核心研发领域（源自 Antigravity 全量历史画像）：",
                "  1. 人形与轮腿强化学习（EngineAI PM01 EDU / T800 零削弱防震荡舞蹈 PPO、Nezha/Jetson 部署、VLA/Lingbotmap）；",
                "  2. 艾灸机器人与穴位视觉（SMPL 人体表面重建、DINOv3/YOLO26、RealSense、协作机械臂 URDF 与阻抗控制）；",
                "  3. 外科手术视觉评估（SurgiVision 缝合视频基准评测）；",
                "  4. CAD 参数化建模与嵌入式硬件（Text-to-CAD、ESP32P4/S3、K230、FOC、PCB/KiCad、循迹小车）；",
                "  5. 多智能体工作台（Corda/铭弦、Obsidian Prism、Antigravity、Codex、OpenClaw、Letta+LCM）；",
                "  6. 语音 TTS/AIGC（GPT-SoVITS、交响乐重编、MiniMax H3、LTX2.5）与 3D/WebGL/UE 雪山场景。",
                "- 界面偏好 Obsidian Prism 晶曜浅色/曜黑深色风格；合法使用本机已授权的官方 `agy` 与 `codex` 订阅通道。",
            ])
            pcon.execute(
                "UPDATE core_memory_blocks SET content = ?, updated_by = 'antigravity-importer', updated_at = ? WHERE block_key = 'human'",
                (human_content[:2500], now_iso),
            )

            # 2) Update `workspace_state`
            ws_content = "\n".join([
                f"- 当前工作台：Corda（铭弦）永续多智能体工作台已全面导入 Antigravity 历史对话与记忆（导入时间 {now_iso[:10]}）。",
                f"- 导入规模：{len(imported_records)} 个有效历史对话（{total_msgs_written} 条不可变原文 · {total_leaf_summaries + total_condensed_summaries} 个 LCM DAG 摘要节点 · {total_memories_written} 条结构化共享记忆），全部按 7 大垂直领域 + 7 大通用职能完成自动分类。",
                "- 隔离保证：全过程零写入 Antigravity 与 Codex 原始库，所有原始副本与整理后 JSONL 沉淀在 `data/imports/antigravity/`。",
                "- 本机 Skills：已原生集成 Codex / Antigravity / Agents / Plugins / Builtin 共 64 个已启用技能，支持按需 `load_skill`。",
                "- 检索纪律：涉及历史项目细节时，优先使用 `lcm_grep` / `read_thread_context` / `lcm_expand` 无损溯源，严禁臆测。",
            ])
            pcon.execute(
                "UPDATE core_memory_blocks SET content = ?, updated_by = 'antigravity-importer', updated_at = ? WHERE block_key = 'workspace_state'",
                (ws_content[:2500], now_iso),
            )

            # 3) Upsert dedicated Letta Core Memory block `antigravity_archive_map`
            dom_lines = []
            for slug, recs in sorted(by_cat_recs.items(), key=lambda kv: -len(kv[1])):
                dom_name = cat_name_map.get(slug, slug)
                dom_lines.append(f"- {dom_name} (`{slug}`): {len(recs)} 对话 / {sum(len(r['messages']) for r in recs)} 条原文")
            archive_block = "\n".join([
                f"已零入侵全量复制并构建 Antigravity 永续记忆库（共 {len(imported_records)} 对话，{total_msgs_written} 原文，{total_leaf_summaries + total_condensed_summaries} DAG 节点，{total_memories_written} 共享记忆）：",
                *dom_lines,
                "【召回规则】任何问题命中上述历史领域时，先查 `mem_agdom_<slug>` / `mem_agpm_*` / `mem_agart_*`，再用 `lcm_grep` 或 `lcm_expand` 穿透至原始对话（ID 格式 `ag_<12位hex>`）。",
                "【原始归档目录】`data/imports/antigravity/raw_conversations/<category>/<cid>.jsonl` 与 `data/memory/domains/<slug>.md`。",
            ])
            pcon.execute(
                """
                INSERT INTO core_memory_blocks (block_key, label, description, content, char_limit, editable_by_agent, updated_by, updated_at)
                VALUES ('antigravity_archive_map', '反重力历史记忆地图 · Archive Map', '全量零入侵导入的 Antigravity 历史对话领域分布与无损溯源入口', ?, 2500, 1, 'antigravity-importer', ?)
                ON CONFLICT(block_key) DO UPDATE SET
                  label = excluded.label,
                  description = excluded.description,
                  content = excluded.content,
                  updated_by = excluded.updated_by,
                  updated_at = excluded.updated_at
                """,
                (archive_block[:2500], now_iso),
            )

            # 5e. Record Collab Event
            pcon.execute(
                """
                INSERT INTO collab_events (event_type, source_thread_id, target_thread_id, entity_id, summary, payload_json, created_at)
                VALUES ('sleep_cycle', 'main', NULL, 'antigravity_full_import', ?, ?, ?)
                """,
                (
                    f"零入侵全量导入 Antigravity 记忆完成：{len(imported_records)} 个分类对话 / {total_msgs_written} 条原文 / {total_leaf_summaries + total_condensed_summaries} 个 DAG 节点 / {total_memories_written} 条永续记忆",
                    json.dumps({
                        "imported_conversations": len(imported_records),
                        "total_messages": total_msgs_written,
                        "leaf_summaries": total_leaf_summaries,
                        "condensed_summaries": total_condensed_summaries,
                        "memories": total_memories_written,
                    }, ensure_ascii=False),
                    now_iso,
                ),
            )

        # 6. Refresh Human-Readable MEMORY.md + topics/*.md + domains/*.md mirrors
        sync_markdown_mirrors(pcon)

        # Verify Corda DB integrity
        ic = pcon.execute("PRAGMA quick_check").fetchone()[0]
    finally:
        pcon.close()

    elapsed_sec = round((datetime.datetime.now(datetime.timezone.utc) - started_at).total_seconds(), 2)
    return {
        "ok": True,
        "elapsed_seconds": elapsed_sec,
        "db_quick_check": ic,
        "source_rows_scanned": len(all_rows),
        "imported_conversations": len(imported_records),
        "hot_visible_threads": sum(1 for r in imported_records if r["status"] == "done"),
        "archived_threads": sum(1 for r in imported_records if r["status"] == "archived"),
        "excluded_records": len(excluded_records),
        "excluded_by_reason": dict(collections.Counter(e["reason"] for e in excluded_records)),
        "total_messages_imported": total_msgs_written,
        "lcm_leaf_summaries": total_leaf_summaries,
        "lcm_condensed_summaries": total_condensed_summaries,
        "shared_memories_built": total_memories_written,
        "curated_project_memories_migrated": len(curated_pm_items),
        "brain_artifacts_distilled": sum(len(v) for v in brain_artifacts.values()),
        "by_category": dict(collections.Counter(r["category"] for r in imported_records)),
        "by_origin": dict(collections.Counter(r["origin"] for r in imported_records)),
        "import_root": str(IMPORT_ROOT),
        "memory_mirror_dir": str(MEMORY_MIRROR_DIR),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Zero-impact Antigravity -> Corda full conversation & perpetual memory importer")
    parser.add_argument("--dry-run", action="store_true", help="Analyze and preview counts without writing into Corda DB")
    args = parser.parse_args()
    res = run_import(dry_run=args.dry_run)
    print(json.dumps(res, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
