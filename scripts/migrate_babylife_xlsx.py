#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把「宝宝生活记录」App 导出的 恩恩数据.xlsx 迁移为本项目 App 可导入的备份 JSON。

只用 Python 3 标准库（zipfile / xml.etree.ElementTree / json / re / hashlib 等），
不引入任何第三方依赖。

──────────────────────────────────────────────────────────────────────────────
⚠ 备份 schema 的权威定义在 src/logic/backup.ts（BackupFile 接口 + parseBackup
  的逐字段严格校验）。只对齐 `format` / `schemaVersion` 这两个字符串是**不够
  的**——同名格式串背后字段的形状（顶层键、baby/activityTypes/records 各自的
  字段与类型、settings 是数组、records[].detail 是 JSON 字符串等）必须逐字段
  与那里一致，否则 App 导入时会整包拒绝。**改动本脚本的输出形状时，必须同步
  核对 src/logic/backup.ts**，不要凭记忆或旧样例文件改。
──────────────────────────────────────────────────────────────────────────────
⚠ records[].detail 的**键名与枚举取值**的权威定义在：
  - 键集合：src/db/seed.ts 的 inputSchema（每个 typeId 允许的 detail 额外键）；
  - 枚举取值：src/components/recordSchema.ts 的 DETAIL_PILL_OPTIONS
    （src/components/RecordFormFields.tsx 据此渲染胶囊选项，其余键是自由文本）；
  - unit 期望值：src/db/seed.ts 的 unit 列。
  本迁移已三次因「较晚确定的契约没有回头传播到迁移脚本」翻车（备份 schema
  形状、endedAt 不变量、detail 键名/枚举值——辅食 name≠foodName 导致
  有名称的辅食在 CSV「名称」列为空），所以产出前由 assert_output_schema 逐条
  校验「键集合 ⊆ inputSchema 键集合」「枚举值 ∈ 胶囊选项」「unit/side 合法」，
  任一违反即报错退出。**改动 seed.ts / recordSchema.ts 时必须同步本脚本的
  APP_EXPECTED_* 常量表**（scripts/test_migrate_babylife_xlsx.py 里有一份
  显式拷贝的单测守住这张表；它读不了 TS，靠人肉同步）。
──────────────────────────────────────────────────────────────────────────────

输出除字段形状外，还必须满足以下**语义不变量**（生成后、写文件前由
assert_output_invariants 逐条自检，任一不成立即报错退出、不产出任何文件；
来源：PRD §5「实现约定」第三条与 src/logic/backup.ts / src/db/schema.ts
的 ended_at 语义）：

1. 不存在 endedAt 为 null 的记录——App 以「ended_at IS NULL」**唯一表示
   进行中**，本数据集没有任何真实的进行中记录；非时长记录留 null 会被
   误判为进行中，首页出现常驻计时条（实测踩到过：「喝水 · 进行中」）。
2. duration 类型（sleep / breastfeed，全集见 src/db/seed.ts 的 metricKind）
   记录 endedAt > startedAt（真实时长区间）。
3. 其余 metricKind（volume / count / measure / text）是瞬时事件，endedAt
   一律等于 startedAt（直接用 startedAt 的原值，不新造时间，也不保留源里
   的「结束时间」；源带不同结束时间的非时长记录在报告 §8.1 逐条告警）。
4. detail 键集合 ⊆ 该 typeId 的 inputSchema（src/db/seed.ts）、枚举键取值 ∈
   DETAIL_PILL_OPTIONS 选项（src/components/recordSchema.ts）、unit ∈
   {None, 类型单位}、side ∈ {None, left, right, both}——由
   assert_output_schema 逐条自检（同上，违反即报错退出）。
──────────────────────────────────────────────────────────────────────────────

用法：
    python3 scripts/migrate_babylife_xlsx.py 恩恩数据.xlsx --out migration-out

产物（写在 --out 目录下）：
    enen-backup.json       App 可导入的备份
    migration-report.txt   校验报告（源信息 / 条数对账 / warning 明细）

实现要点（与迁移约定一一对应）：
- xlsx 按 OOXML 读取：workbook.xml 取 sheet 名与 r:id，workbook.xml.rels 把
  r:id 解析成包内路径；单元格 t="s" 时 <v> 是 sharedStrings 下标，
  t="inlineStr" 取 <is> 文本，否则 <v> 为字面值；空单元格不出现在 XML 里，
  必须用 r="B7" 这类引用解析列号，不能假设列连续。
- 列映射按第 1 行表头名进行，不依赖列顺序；表头与预期不符记 warning。
- 时间只接受 YYYY-MM-DD HH:mm[:ss]，按 --tz-offset 解释为 epoch 毫秒；
  解析失败一律 warning 并跳过该行，绝不猜测。
- 期望条数（EXPECTED_COUNTS）只用于报告对账，不参与解析逻辑。
"""

import argparse
import hashlib
import json
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path

# ---------------------------------------------------------------- OOXML 常量

MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'


def _m(tag):
    return '{%s}%s' % (MAIN_NS, tag)


# ---------------------------------------------------------------- 迁移约定

SHEET_SUFFIX = '（恩恩）'

# 各 sheet 预期表头（实测值；列映射按表头名进行，顺序无关）
EXPECTED_HEADERS = {
    '母乳': ['开始时间', '结束时间', '量', '选项', '左侧时长', '右侧时长', '开始侧', '备注'],
    '配方奶': ['开始时间', '结束时间', '量', '备注'],
    '睡眠': ['开始时间', '结束时间', '时长', '备注'],
    '大便': ['时间', '描述', '大便性状', '颜色', '备注'],
    '小便': ['时间', '备注'],
    '换尿布': ['时间', '备注'],
    '挤奶': ['时间', '量', '备注'],
    '辅食': ['时间', '结束时间', '名称', '备注'],
    '喝水': ['时间', '量', '备注'],
    '身高': ['时间', '身高', '备注'],
    '体重': ['时间', '体重', '备注'],
    '头围': ['时间', '头围', '备注'],
    '体温': ['时间', '体温', '备注'],
    '营养品': ['时间', '名称', '备注'],
    '用药': ['时间', '名称', '备注'],
    '疫苗': ['时间', '名称', '备注'],
    '里程碑': ['时间', '名称', '备注'],
    '日记': ['时间', '日记标题', '日记内容'],
    '备忘录': ['时间', '备忘录'],
    '自定义项目': ['开始时间', '结束时间', '活动名称', '名称或数值', '备注'],
}

# 「名称或数值」列的实测表头名；容忍任务文档里出现过的别名「名字或数值」
VALUE_COLUMN_ALIASES = ('名称或数值', '名字或数值')

# 自定义项目「活动名称」→ 内置 typeId（冻结映射）；未列出的走动态自定义类型
CUSTOM_NAME_MAP = {
    'AD': 'vitamin_ad',
    '铁': 'iron',
    '钙': 'calcium',
    'DHA': 'dha',
    '果泥': 'puree',
    '洗澡': 'bath',
}

# 换尿布「备注」中的性状词
CONSISTENCY_WORDS = frozenset({'膏', '干', '稀'})

# 源单元格为空触发的告警：报告中原始内容为空串也要照实显示（''）
EMPTY_RAW_CATEGORIES = frozenset({'missing_source_value', 'missing_source_name'})

# 时长型 typeId（metricKind='duration'，全集见 src/db/seed.ts）：endedAt 表示
# 真实区间。其余所有可产出的类型 metricKind 均属 volume/count/measure/text，
# 是瞬时事件，endedAt 必须等于 startedAt——PRD §5「实现约定」：App 以
# 「ended_at IS NULL」唯一表示进行中，非时长记录留 null 会被误判为进行中、
# 首页冒出常驻计时条（M2b-2 在 App 侧落地，迁移输出必须遵守同一条约定）。
DURATION_TYPE_IDS = frozenset({'sleep', 'breastfeed'})

# ── App 侧权威期望表（同步义务见模块头部 ⚠ 段）─────────────────────────────
# 来源（逐字段转抄，勿凭记忆改）：
#   APP_EXPECTED_DETAIL_KEYS ← src/db/seed.ts 的 inputSchema（JSON 数组字符串，
#       null → 空集合；App 录入表单按它渲染字段，多余键不会被任何表单展示，
#       CSV 导出也只读这些键，schema 外键等于丢失）；
#   APP_EXPECTED_UNIT        ← src/db/seed.ts 的 unit 列（记录 unit 只允许
#       None 或该类型的单位；App 自己录入时也只在 amount 非空时写 type.unit，
#       见 app/record/[typeId].tsx 的 unit 分支）；
#   APP_ENUM_OPTIONS         ← src/components/recordSchema.ts 的
#       DETAIL_PILL_OPTIONS（这些键的取值必须是选项之一；其余 detail 键是
#       自由文本，无取值约束）。
# 改动 seed.ts / recordSchema.ts 时必须同步这里，并同步
# scripts/test_migrate_babylife_xlsx.py 里的显式拷贝断言。
APP_EXPECTED_DETAIL_KEYS = {
    'sleep': frozenset(),
    'breastfeed': frozenset({'leftMinutes', 'rightMinutes', 'startSide'}),
    'formula': frozenset(),
    'breastmilk_bottle': frozenset(),
    'solid': frozenset({'foodName', 'amountRatio'}),
    'water': frozenset(),
    'pee': frozenset({'amountRatio'}),
    'diaper': frozenset({'diaperKind'}),
    'stool': frozenset({'amountRatio', 'consistency', 'color'}),
    'vitamin_ad': frozenset({'dosage'}),
    'iron': frozenset({'dosage'}),
    'bath': frozenset(),
    'pump': frozenset({'durationMinutes'}),
    'puree': frozenset({'dosage'}),
    'calcium': frozenset({'dosage'}),
    'dha': frozenset({'dosage'}),
    'temperature': frozenset({'method'}),
    'medication': frozenset({'drugName', 'dosage', 'route'}),
    'vaccine': frozenset({'vaccineName', 'doseNumber', 'site'}),
    'symptom': frozenset({'symptom', 'severity'}),
    'height': frozenset(),
    'weight': frozenset(),
    'head_circumference': frozenset(),
}

APP_EXPECTED_UNIT = {
    'sleep': None,
    'breastfeed': None,
    'formula': 'ml',
    'breastmilk_bottle': 'ml',
    'solid': None,
    'water': 'ml',
    'pee': None,
    'diaper': None,
    'stool': None,
    'vitamin_ad': None,
    'iron': None,
    'bath': None,
    'pump': 'ml',
    'puree': None,
    'calcium': None,
    'dha': None,
    'temperature': '℃',
    'medication': None,
    'vaccine': None,
    'symptom': None,
    'height': 'cm',
    'weight': 'kg',
    'head_circumference': 'cm',
}

APP_ENUM_OPTIONS = {
    'amountRatio': ('少', '中', '多'),
    'consistency': ('膏', '干', '稀'),
    'color': ('黄', '绿', '棕', '黑', '白'),
    'method': ('腋', '额', '耳', '肛'),
    'severity': ('轻', '中', '重'),
}

# record.side 的允许取值（App 侧直接哺乳的侧别语义；源数据用 左侧/右侧/两侧，
# 在 _h_breast 的 side_map 映射为英文键）
APP_SIDE_VALUES = frozenset({'left', 'right', 'both'})

# 源「大便-描述」列的量词 → App 胶囊选项（recordSchema DETAIL_PILL_OPTIONS
# 的 amountRatio）映射。源词汇 量少/量中等/量多 与选项 少/中/多 一一对应，
# 不在表内又不在选项里的值交由 assert_output_schema 报错退出（绝不静默丢弃）。
AMOUNT_RATIO_SOURCE_MAP = {
    '量少': '少',
    '量中等': '中',
    '量多': '多',
    '少': '少',
    '中': '中',
    '多': '多',
}

# 可选期望条数对账表（默认留空；如需按源表人工对账可自行填入，绝不参与解析）
EXPECTED_COUNTS = {}

SHEET_STATUS_LABELS = {
    'ok': '正常',
    'skipped': '跳过（仅表头/空表）',
    'unmapped': '跳过（无类型映射）',
    'unknown': '跳过（未知 sheet 名）',
    'missing-time-column': '跳过（缺时间列）',
    'missing-essential-column': '跳过（缺关键列）',
}


# ---------------------------------------------------------------- 纯逻辑函数

def parse_tz_offset(text):
    """'+08:00' → timezone(timedelta(hours=8))；非法输入抛 ValueError。"""
    m = re.fullmatch(r'([+-])(\d{1,2}):?(\d{2})', (text or '').strip())
    if not m:
        raise ValueError('非法时区偏移: %r（形如 +08:00）' % (text,))
    delta = timedelta(hours=int(m.group(2)), minutes=int(m.group(3)))
    if m.group(1) == '-':
        delta = -delta
    return timezone(delta)


def column_index_from_ref(ref):
    """'A1'→0、'H5'→7、'AA1'→26；非法引用抛 ValueError。"""
    m = re.fullmatch(r'([A-Za-z]+)(\d+)', ref or '')
    if not m:
        raise ValueError('非法单元格引用: %r' % (ref,))
    col = 0
    for ch in m.group(1).upper():
        col = col * 26 + (ord(ch) - ord('A') + 1)
    return col - 1


_DURATION_RE = re.compile(r'(?:(\d+)\s*小时)?\s*(?:(\d+)\s*分钟)?')


def parse_duration_minutes(text):
    """中文时长 → 分钟整数。

    '10小时30分钟'→630、'31分钟'→31、'2小时28分钟'→148、'1小时'→60、
    '0分钟'→0；空串/None/缺单位/非法输入 → None（不猜测）。
    """
    if text is None:
        return None
    s = str(text).strip()
    if not s:
        return None
    m = _DURATION_RE.fullmatch(s)
    if not m or (m.group(1) is None and m.group(2) is None):
        return None
    return int(m.group(1) or 0) * 60 + int(m.group(2) or 0)


def parse_minutes_loose(text):
    """左侧/右侧时长列专用：中文时长或裸分钟数 → 分钟整数；否则 None。

    实测该列为纯数字（如 '4'、'226'，单位即分钟），与「量」列的
    '4分钟' 格式不同；列名本身已约定单位，按分钟解释不属于猜测。
    """
    minutes = parse_duration_minutes(text)
    if minutes is not None:
        return minutes
    if text is None:
        return None
    s = str(text).strip()
    if re.fullmatch(r'\d+', s):
        return int(s)
    return None


_VALUE_RE = re.compile(r'(-?\d+(?:\.\d+)?)\s*(ml|℃|cm|kg|g)?', re.IGNORECASE)


def parse_value_unit(text):
    """数值+单位拆分。

    '70 ml'→(70.0,'ml')、'15 ml'→(15.0,'ml')、'36.8 ℃'→(36.8,'℃')、
    纯数字 '70'→(70.0, None)；'4分钟'/空/非法 → None（应走时长解析的
    输入不属于数值+单位）。
    """
    if text is None:
        return None
    s = str(text).strip()
    if not s:
        return None
    m = _VALUE_RE.fullmatch(s)
    if not m:
        return None
    unit = m.group(2)
    if unit is not None and unit != '℃':
        unit = unit.lower()
    return float(m.group(1)), unit


_DT_FORMATS = ('%Y-%m-%d %H:%M:%S', '%Y-%m-%d %H:%M')


def parse_datetime_ms(text, tz):
    """'YYYY-MM-DD HH:mm[:ss]' 按 tz 解释为 epoch 毫秒；空/非法 → None。"""
    if text is None:
        return None
    s = str(text).strip()
    if not s:
        return None
    for fmt in _DT_FORMATS:
        try:
            dt = datetime.strptime(s, fmt)
        except ValueError:
            continue
        return int(round(dt.replace(tzinfo=tz).timestamp() * 1000))
    return None


def duration_exceeds_tolerance(stated_minutes, started_ms, ended_ms, tolerance_ms=60000):
    """时长列与时间戳差值是否超过容差（默认 1 分钟）。

    任一入参缺失（None）视为无法比较，返回 False（不告警）。
    """
    if stated_minutes is None or started_ms is None or ended_ms is None:
        return False
    return abs((ended_ms - started_ms) - stated_minutes * 60000) > tolerance_ms


def normalize_text(text):
    """文本字段规整：换行（含 \r\n）替换为空格，再去首尾空白。None → ''。"""
    if text is None:
        return ''
    s = str(text).replace('\r\n', '\n').replace('\r', '\n')
    return re.sub(r'\s*\n\s*', ' ', s).strip()


def classify_note(raw, consistency_words=frozenset()):
    """「备注」列歧义消解（小便/换尿布把不同语义塞进同一列）。

    返回 (kind, value)：
      ('empty', None)        空白
      ('count', int)         纯数字（含 '4\\n'、'\\n3' 这类残留）
      ('consistency', str)   命中性状词（膏/干/稀）
      ('other', str)         其他文本（交由调用方决定：警告并保留为备注）
    """
    text = normalize_text(raw)
    if text == '':
        return 'empty', None
    if text in consistency_words:
        return 'consistency', text
    if re.fullmatch(r'\d+', text):
        return 'count', int(text)
    return 'other', text


def slugify(name):
    """活动名 → slug：小写、非文字字符折叠为 '-'。保留 CJK，空结果返回 ''。"""
    s = re.sub(r'[^\w]+', '-', str(name).strip().lower())
    return s.strip('-')


def txt(row, key):
    """从 {表头名: 原始文本} 里取规整后的文本，缺列返回 ''。"""
    return normalize_text(row.get(key, ''))


# ---------------------------------------------------------------- xlsx 读取

def _collect_t_text(el):
    """拼接元素下的 <t> 文本（直接子节点 <t> 与 <r><t>；跳过 <rPh> 拼音）。"""
    parts = []
    for child in el:
        tag = child.tag
        if tag == _m('t'):
            parts.append(child.text or '')
        elif tag == _m('r'):
            for t in child.findall(_m('t')):
                parts.append(t.text or '')
        # <rPh>/<f> 等：忽略
    return ''.join(parts)


def read_shared_strings(zf):
    """xl/sharedStrings.xml → 字符串列表；文件不存在时返回 []。"""
    if 'xl/sharedStrings.xml' not in zf.namelist():
        return []
    root = ET.fromstring(zf.read('xl/sharedStrings.xml'))
    return [_collect_t_text(si) for si in root.iter(_m('si'))]


def _resolve_part(target):
    """rels 的 Target → 包内路径（相对路径补 xl/ 前缀，绝对路径去头斜杠）。"""
    t = target.replace('\\', '/')
    if t.startswith('/'):
        return t.lstrip('/')
    if t.startswith('xl/'):
        return t
    return 'xl/' + t


def read_sheet_targets(zf):
    """返回 [(sheet 名, 包内 xml 路径)]，按 workbook 顺序。"""
    root = ET.fromstring(zf.read('xl/workbook.xml'))
    rels_root = ET.fromstring(zf.read('xl/_rels/workbook.xml.rels'))
    rels = {rel.get('Id'): (rel.get('Target') or '')
            for rel in rels_root.iter('{%s}Relationship' % PKG_REL_NS)}
    sheets = []
    for sh in root.iter(_m('sheet')):
        name = sh.get('name') or ''
        rid = sh.get('{%s}id' % REL_NS)
        if rid is None:  # 兜底：兼容任意前缀的 id 属性
            for key, value in sh.attrib.items():
                if key.endswith('}id'):
                    rid = value
                    break
        target = rels.get(rid)
        if target is None:
            raise ValueError('workbook.xml 中 sheet %r 的 r:id=%r 缺少关系映射' % (name, rid))
        sheets.append((name, _resolve_part(target)))
    return sheets


def _cell_text(c, shared):
    """单元格取值：t="s" 查 sharedStrings；t="inlineStr" 取 <is>；否则 <v> 字面值。"""
    t = c.get('t')
    if t == 'inlineStr':
        is_el = c.find(_m('is'))
        return _collect_t_text(is_el) if is_el is not None else ''
    v = c.find(_m('v'))
    raw = v.text if (v is not None and v.text is not None) else ''
    if t == 's':
        idx_text = raw.strip()
        if not idx_text:
            return ''
        try:
            return shared[int(idx_text)]
        except (ValueError, IndexError) as exc:
            raise ValueError('sharedStrings 下标非法: %r' % (idx_text,)) from exc
    return raw


def read_sheet_rows(zf, part, shared):
    """读取一个 sheet → [(行号, {列号: 原始文本})]，含表头行。

    列号一律从 r="B7" 引用解析（空单元格不出现在 XML 里）；
    个别缺失 r 属性时按出现顺序回退。
    """
    root = ET.fromstring(zf.read(part))
    sheet_data = root.find(_m('sheetData'))
    if sheet_data is None:
        return []
    rows = []
    next_row = 1
    for row_el in sheet_data.findall(_m('row')):
        r_attr = row_el.get('r')
        rownum = int(r_attr) if r_attr and r_attr.isdigit() else next_row
        next_row = rownum + 1
        cells = {}
        next_col = 0
        for c in row_el.findall(_m('c')):
            ref = c.get('r')
            if ref:
                try:
                    col = column_index_from_ref(ref)
                except ValueError:
                    col = next_col
            else:
                col = next_col
            next_col = col + 1
            cells[col] = _cell_text(c, shared)
        rows.append((rownum, cells))
    return rows


# ---------------------------------------------------------------- 迁移核心

def _measure_handler(type_id, value_col):
    """身高/体重/头围/体温这类 measure 型 sheet 的处理函数。"""

    def handler(self, sheet, rownum, row, start):
        amount, unit = self._volume(sheet, rownum, row, value_col)
        return self._record(type_id, start, None, amount=amount, unit=unit,
                            note=txt(row, '备注'))

    return handler


def _named_handler(type_id, name_key):
    """用药/疫苗这类「名称」型 sheet 的处理函数。

    name_key 是该 typeId 在 src/db/seed.ts inputSchema 里的名称键
    （medication → drugName、vaccine → vaccineName），不是泛用的 'name'。
    """

    def handler(self, sheet, rownum, row, start):
        detail = {}
        name = txt(row, '名称')
        if name:
            detail[name_key] = name
        else:
            self.warn('missing_source_name', sheet, rownum,
                      '「名称」为空，detail.%s 缺失（源单元格为空）' % name_key, raw='')
        return self._record(type_id, start, None, detail=detail, note=txt(row, '备注'))

    return handler


class Migrator:
    """把各 sheet 的数据行转换为备份 records，收集 warning 与统计。"""

    def __init__(self, tz):
        self.tz = tz
        self.warnings = []
        self.records = []
        self.sheet_stats = []      # [{'sheet','base','status','count'}]
        self.custom_types = {}     # 动态 typeId → 原始活动名
        self._auto_seq = 0
        # 源行带「结束时间」但被覆写为 startedAt 的非时长记录（报告 §8 逐条
        # 列出；覆写本身保留——不变量优先，见 _record 内注释）
        self.overwrites = []
        # 当前正在处理的源行（sheet 名, Excel 行号），供 _record 记录覆写来源
        self._row_ctx = ('-', '-')
        # 因 schema 外键被移除的 detail.statedMinutes 计数（按 typeId）
        self.stated_minutes_dropped = {}

    # ---- 基础设施 ----

    def warn(self, category, sheet, row, reason, raw=''):
        self.warnings.append({
            'category': category,
            'sheet': sheet,
            'row': row,
            'reason': reason,
            'raw': raw,
        })

    def _record(self, type_id, start, end, amount=None, unit=None,
                count=None, side=None, detail=None, note=''):
        # unit 只允许 None 或该类型的权威单位（seed.ts unit 列）。源「量」列
        # 偶有裸数字（无单位）：App 自己录入时也是 amount 非空就写 type.unit
        # （app/record/[typeId].tsx），这里对齐同一行为并告警，绝不用猜的单位。
        if unit is None and amount is not None:
            canonical = APP_EXPECTED_UNIT.get(type_id)
            if canonical is not None:
                unit = canonical
                self.warn('unit_defaulted', self._row_ctx[0], self._row_ctx[1],
                          '「量」无单位，按类型缺省单位 %s 补记（对齐 App 录入行为）'
                          % canonical, raw='')
        # detail 的 DB 列是 TEXT（src/db/schema.ts），App 校验要求「JSON 字符串
        # 或 null」（src/logic/backup.ts isStrOrNull）——嵌套对象会被整包拒绝。
        # 空对象序列化为 null（不是缺键：records[i] 每个键都必须存在且类型正确）。
        if type_id not in DURATION_TYPE_IDS:
            # 非时长类型是瞬时事件：endedAt 一律写 startedAt（用原值，不新造
            # 时间，也不保留源「结束时间」、不留 null）——App 以
            # 「ended_at IS NULL」唯一表示进行中（PRD §5「实现约定」第三条）。
            # 源行真的带了不同「结束时间」的，记入 overwrites 供报告 §8 逐条
            # 告警（覆写保留，不变量优先；非时长类型的「结束时间」无对应语义）。
            if end is not None and end != start:
                self.overwrites.append({
                    'sheet': self._row_ctx[0],
                    'row': self._row_ctx[1],
                    'typeId': type_id,
                    'startedAt': start,
                    'sourceEndedAt': end,
                })
            end = start
        rec = {
            'id': None,  # 排序后统一编号
            'typeId': type_id,
            'startedAt': start,
            'endedAt': end,
            'amount': amount,
            'unit': unit,
            'count': count,
            'side': side,
            'detail': json.dumps(detail, ensure_ascii=False) if detail else None,
            'note': note or '',
            'createdAt': start,
            'updatedAt': start,
            'isDeleted': 0,
        }
        return rec

    def _start_ms(self, sheet, rownum, row, col):
        """起始时间列：为空或解析失败都告警并返回 None（调用方跳过该行）。"""
        raw = row.get(col, '')
        ms = parse_datetime_ms(raw, self.tz)
        if ms is None:
            if not str(raw).strip():
                self.warn('time_invalid', sheet, rownum, '「%s」为空，整行跳过' % col, raw=str(raw))
            else:
                self.warn('time_invalid', sheet, rownum,
                          '无法解析「%s」（仅接受 YYYY-MM-DD HH:mm[:ss]），整行跳过' % col, raw=str(raw))
        return ms

    def _end_ms(self, sheet, rownum, row, col='结束时间'):
        """结束时间列：缺失返回 None；解析失败告警后按缺失处理（不丢整行）。"""
        raw = row.get(col, '')
        if not str(raw).strip():
            return None
        ms = parse_datetime_ms(raw, self.tz)
        if ms is None:
            self.warn('time_invalid', sheet, rownum,
                      '无法解析「%s」，按缺失处理' % col, raw=str(raw))
        return ms

    def _volume(self, sheet, rownum, row, col):
        """数值+单位列 → (amount, unit)；返回 (None, None) 时区分两种告警：
        源单元格为空 → missing_source_value；有内容但解析失败 → value_invalid。"""
        raw = txt(row, col)
        if not raw:
            self.warn('missing_source_value', sheet, rownum,
                      '「%s」为空，amount 置 null（源单元格为空，非解析失败）' % col, raw='')
            return None, None
        parsed = parse_value_unit(raw)
        if parsed is None:
            self.warn('value_invalid', sheet, rownum,
                      '「%s」无法解析为数值+单位' % col, raw=raw)
            return None, None
        return parsed

    def _register_custom_type(self, name):
        """未知活动名 → 动态自定义 typeId（不丢数据），同名复用。"""
        slug = slugify(name)
        base_id = ('custom_' + slug) if slug else \
            'custom_' + hashlib.sha1(name.encode('utf-8')).hexdigest()[:8]
        type_id = base_id
        n = 1
        while type_id in self.custom_types and self.custom_types[type_id] != name:
            n += 1
            type_id = '%s-%d' % (base_id, n)
        self.custom_types[type_id] = name
        return type_id

    # ---- sheet 级处理 ----

    def process_sheet(self, sheet_name, rows):
        base = sheet_name
        if sheet_name.endswith(SHEET_SUFFIX):
            base = sheet_name[:-len(SHEET_SUFFIX)]
        expected = EXPECTED_HEADERS.get(base)
        if expected is None:
            self.warn('unknown_sheet', sheet_name, '-', 'sheet 名不在映射表中，整表跳过')
            self.sheet_stats.append({'sheet': sheet_name, 'base': base,
                                     'status': 'unknown', 'count': 0})
            return
        if len(rows) <= 1:  # 无行或只有表头 → 跳过且不计为错误
            self.sheet_stats.append({'sheet': sheet_name, 'base': base,
                                     'status': 'skipped', 'count': 0})
            return

        header_map = {}
        for col, raw in rows[0][1].items():
            name = normalize_text(raw)
            if name:
                header_map[col] = name
        actual_headers = [header_map[c] for c in sorted(header_map)]
        data_rows = rows[1:]

        if set(actual_headers) != set(expected):
            missing = [h for h in expected if h not in actual_headers]
            extra = [h for h in actual_headers if h not in expected]
            self.warn('header_mismatch', sheet_name, rows[0][0],
                      '表头与预期不符（缺 %s；多 %s）'
                      % (missing or '无', extra or '无'),
                      raw=' | '.join(actual_headers))

        time_col = '开始时间' if '开始时间' in expected else '时间'
        if time_col not in actual_headers:
            self.warn('header_mismatch', sheet_name, rows[0][0],
                      '缺少时间列「%s」，整表跳过' % time_col,
                      raw=' | '.join(actual_headers))
            self.sheet_stats.append({'sheet': sheet_name, 'base': base,
                                     'status': 'missing-time-column', 'count': 0})
            return
        essential = {'母乳': '选项', '自定义项目': '活动名称'}.get(base)
        if essential and essential not in actual_headers:
            self.warn('header_mismatch', sheet_name, rows[0][0],
                      '缺少关键列「%s」，整表跳过' % essential,
                      raw=' | '.join(actual_headers))
            self.sheet_stats.append({'sheet': sheet_name, 'base': base,
                                     'status': 'missing-essential-column', 'count': 0})
            return

        handler = self.HANDLERS.get(base)
        if handler is None:  # 营养品/里程碑/日记/备忘录等：冻结映射表未定义类型
            self.warn('unmapped_sheet', sheet_name, '-',
                      '有 %d 行数据但冻结映射表未定义类型，整表跳过' % len(data_rows))
            self.sheet_stats.append({'sheet': sheet_name, 'base': base,
                                     'status': 'unmapped', 'count': 0})
            return

        count = 0
        for rownum, cells in data_rows:
            row = {}
            for col, raw in cells.items():
                h = header_map.get(col)
                if h:
                    row[h] = raw
            if not any(normalize_text(v) for v in row.values()):
                continue  # 整行空白：静默跳过
            start = self._start_ms(sheet_name, rownum, row, time_col)
            if start is None:
                continue
            self._row_ctx = (sheet_name, rownum)
            rec = handler(self, sheet_name, rownum, row, start)
            if rec is not None:
                self._auto_seq += 1
                rec['_seq'] = self._auto_seq
                self.records.append(rec)
                count += 1
        self.sheet_stats.append({'sheet': sheet_name, 'base': base,
                                 'status': 'ok', 'count': count})

    # ---- 各 sheet 的行级处理 ----

    def _h_breast(self, sheet, rownum, row, start):
        option = txt(row, '选项')
        end = self._end_ms(sheet, rownum, row)
        note = txt(row, '备注')
        if option == '瓶喂':
            amount, unit = self._volume(sheet, rownum, row, '量')
            return self._record('breastmilk_bottle', start, end,
                                amount=amount, unit=unit, note=note)
        side_map = {'左侧': 'left', '右侧': 'right', '两侧': 'both'}
        if option == '':
            # 实测存在「选项」为空的直接哺乳行：类型仍是 breastfeed，side 未知置 null
            side = None
            self.warn('option_missing', sheet, rownum,
                      '母乳「选项」为空，按直接哺乳处理（side=null）')
        elif option not in side_map:
            self.warn('option_unknown', sheet, rownum,
                      '母乳「选项」无法识别（左侧/右侧/两侧/瓶喂），整行跳过', raw=option)
            return None
        else:
            side = side_map[option]
        stated = None
        raw_q = txt(row, '量')
        if raw_q:
            stated = parse_duration_minutes(raw_q)
            if stated is None:
                self.warn('duration_invalid', sheet, rownum,
                          '母乳「量」无法解析为时长', raw=raw_q)
        final_end = end
        if final_end is None:
            if stated is not None:
                # 规则 5：缺结束时间 → 开始时间 + 量（分钟）反推
                final_end = start + stated * 60000
                self.warn('derived_end_time', sheet, rownum,
                          '缺少结束时间，用「量」反推 endedAt（+ %d 分钟）' % stated, raw=raw_q)
            else:
                self.warn('end_time_missing', sheet, rownum,
                          '缺少结束时间且「量」无法反推，endedAt 置空', raw=raw_q)
        detail = {}
        if stated is not None:
            # 源「量」（分钟）只用于缺结束时间时的反推（规则 5），不写入
            # detail：breastfeed 的 inputSchema（src/db/seed.ts）只有
            # leftMinutes/rightMinutes/startSide，statedMinutes 是 schema 外键，
            # App 与 CSV 都不读取；时长以时间戳差为权威（规则 4）。
            self.stated_minutes_dropped['breastfeed'] = \
                self.stated_minutes_dropped.get('breastfeed', 0) + 1
        for col, key in (('左侧时长', 'leftMinutes'), ('右侧时长', 'rightMinutes')):
            raw_v = txt(row, col)
            if raw_v:
                mins = parse_minutes_loose(raw_v)
                if mins is None:
                    self.warn('duration_invalid', sheet, rownum,
                              '「%s」无法解析为时长' % col, raw=raw_v)
                else:
                    detail[key] = mins
        start_side = txt(row, '开始侧')
        if start_side:
            detail['startSide'] = start_side
        return self._record('breastfeed', start, final_end,
                            side=side, detail=detail, note=note)

    def _h_formula(self, sheet, rownum, row, start):
        end = self._end_ms(sheet, rownum, row)
        amount, unit = self._volume(sheet, rownum, row, '量')
        return self._record('formula', start, end, amount=amount, unit=unit,
                            note=txt(row, '备注'))

    def _h_sleep(self, sheet, rownum, row, start):
        end = self._end_ms(sheet, rownum, row)
        if end is None:
            self.warn('end_time_missing', sheet, rownum,
                      '睡眠缺少结束时间，endedAt 置空')
        stated = None
        raw_d = txt(row, '时长')
        if raw_d:
            stated = parse_duration_minutes(raw_d)
            if stated is None:
                self.warn('duration_invalid', sheet, rownum,
                          '睡眠「时长」无法解析', raw=raw_d)
        # 规则 4：时间戳差是权威值；与时长差 > 1 分钟才告警（源数据按分钟四舍五入）
        if duration_exceeds_tolerance(stated, start, end):
            actual_min = (end - start) / 60000.0
            self.warn('duration_mismatch', sheet, rownum,
                      '「时长」(%d 分钟) 与时间差 (%.2f 分钟) 相差超过 1 分钟，以时间戳为准'
                      % (stated, actual_min), raw=raw_d)
        detail = {}
        if stated is not None:
            # 源「时长」列（分钟）不写入 detail：sleep 的 inputSchema（src/db/
            # seed.ts）为 null（无任何额外键），statedMinutes 是 schema 外键，
            # App 与 CSV 都不读取；时长以时间戳差为权威（规则 4），与「时长」
            # 列的偏差已由 duration_mismatch 告警保留在报告里。
            self.stated_minutes_dropped['sleep'] = \
                self.stated_minutes_dropped.get('sleep', 0) + 1
        return self._record('sleep', start, end, detail=detail, note=txt(row, '备注'))

    def _h_stool(self, sheet, rownum, row, start):
        detail = {}
        amount_ratio = AMOUNT_RATIO_SOURCE_MAP.get(txt(row, '描述'))
        if amount_ratio is not None:
            if amount_ratio != txt(row, '描述'):
                self.warn('amount_ratio_mapped', sheet, rownum,
                          '大便「描述」%r 不在 App 胶囊选项（少/中/多）内，'
                          '按最近选项映射为 %r' % (txt(row, '描述'), amount_ratio),
                          raw=txt(row, '描述'))
            detail['amountRatio'] = amount_ratio
        consistency = txt(row, '备注')
        if consistency:
            detail['consistency'] = consistency
        for col in ('大便性状', '颜色'):  # 实测全空；非空但无冻结映射时告警并丢弃
            value = txt(row, col)
            if value:
                self.warn('unexpected_value', sheet, rownum,
                          '「%s」非空但冻结映射未定义目标字段，已忽略' % col, raw=value)
        return self._record('stool', start, None, count=1, detail=detail)

    def _h_pee(self, sheet, rownum, row, start):
        kind, value = classify_note(row.get('备注', ''))
        count, note = 1, ''
        if kind == 'count':
            count = value
        elif kind == 'other':
            self.warn('note_unrecognized', sheet, rownum,
                      '小便「备注」既非数字也非空，保留为备注，count=1', raw=value)
            note = value
        return self._record('pee', start, None, count=count, note=note)

    def _h_diaper(self, sheet, rownum, row, start):
        kind, value = classify_note(row.get('备注', ''), CONSISTENCY_WORDS)
        count, detail, note = 1, {}, ''
        if kind == 'count':
            count = value
        elif kind == 'consistency':
            # 换尿布的 inputSchema（src/db/seed.ts）只有 diaperKind，没有
            # consistency 键——源备注里的性状词映射到最近的合法键 diaperKind
            # （App 表单自由文本，CSV count 族「量」列读取 diaperKind），
            # 不静默丢弃；取值 膏/干/稀 本身合法（consistency 胶囊选项）。
            detail['diaperKind'] = value
            self.warn('note_as_diaper_kind', sheet, rownum,
                      '换尿布「备注」为性状描述 %r，inputSchema 无 consistency '
                      '键，映射到最近的合法键 diaperKind（count=1）' % value,
                      raw=value)
        elif kind == 'other':
            self.warn('note_unrecognized', sheet, rownum,
                      '换尿布「备注」非数字也非性状词，保留为备注，count=1', raw=value)
            note = value
        return self._record('diaper', start, None, count=count,
                            detail=detail, note=note)

    def _h_pump(self, sheet, rownum, row, start):
        amount, unit = self._volume(sheet, rownum, row, '量')
        return self._record('pump', start, None, amount=amount, unit=unit,
                            note=txt(row, '备注'))

    def _h_solid(self, sheet, rownum, row, start):
        end = self._end_ms(sheet, rownum, row)
        detail = {}
        name = txt(row, '名称')
        if name:
            # 键名以 src/db/seed.ts 的 solid inputSchema 为准：foodName
            # （CSV named 族「名称」列读取 detail.foodName；曾误写 'name'
            # 导致有名称的辅食在 CSV「名称」列为空）。
            detail['foodName'] = name
        else:
            self.warn('missing_source_name', sheet, rownum,
                      '「名称」为空，detail.foodName 缺失（源单元格为空）', raw='')
        return self._record('solid', start, end, detail=detail, note=txt(row, '备注'))

    def _h_water(self, sheet, rownum, row, start):
        amount, unit = self._volume(sheet, rownum, row, '量')
        return self._record('water', start, None, amount=amount, unit=unit,
                            note=txt(row, '备注'))

    def _h_custom(self, sheet, rownum, row, start):
        name = txt(row, '活动名称')
        if not name:
            self.warn('custom_name_missing', sheet, rownum,
                      '自定义项目缺少「活动名称」，整行跳过')
            return None
        if name in CUSTOM_NAME_MAP:
            type_id = CUSTOM_NAME_MAP[name]
        else:
            type_id = self._register_custom_type(name)
            self.warn('unknown_custom_activity', sheet, rownum,
                      '未知活动名称「%s」，已建自定义类型 %s（count 型）' % (name, type_id),
                      raw=name)
        end = self._end_ms(sheet, rownum, row)
        detail = {}
        raw_value = txt(row, '名称或数值') or txt(row, '名字或数值')
        if raw_value:
            expected = APP_EXPECTED_DETAIL_KEYS.get(type_id, frozenset())
            if 'dosage' in expected:
                # AD/铁/钙/DHA/果泥的 inputSchema 是 ['dosage']：源「名称或数值」
                # 映射到该键（不是泛用的 'value'）。
                detail['dosage'] = raw_value
            else:
                # bath（inputSchema null）与动态自定义类型没有可承接的键：
                # schema 外键会被 App/CSV 无视，按告警丢弃（不静默——报告 §6/§8
                # 可见；真实数据集中该列对这些活动为空，本分支 0 条命中）。
                self.warn('custom_value_dropped', sheet, rownum,
                          '「名称或数值」%r 在类型 %s 的 inputSchema %s 中无对应键，'
                          '已丢弃（不写入 schema 外键）'
                          % (raw_value, type_id, sorted(expected) or '（空）'),
                          raw=raw_value)
        return self._record(type_id, start, end, count=1, detail=detail,
                            note=txt(row, '备注'))

    HANDLERS = {
        '母乳': _h_breast,
        '配方奶': _h_formula,
        '睡眠': _h_sleep,
        '大便': _h_stool,
        '小便': _h_pee,
        '换尿布': _h_diaper,
        '挤奶': _h_pump,
        '辅食': _h_solid,
        '喝水': _h_water,
        '身高': _measure_handler('height', '身高'),
        '体重': _measure_handler('weight', '体重'),
        '头围': _measure_handler('head_circumference', '头围'),
        '体温': _measure_handler('temperature', '体温'),
        '用药': _named_handler('medication', 'drugName'),
        '疫苗': _named_handler('vaccine', 'vaccineName'),
        '自定义项目': _h_custom,
    }


# ---------------------------------------------------------------- 产物组装

def extract_baby_name(sheets, migrator):
    """从 sheet 名的「（恩恩）」后缀提取宝宝名；提取不到置空并告警。"""
    names = []
    for sheet_name, _ in sheets:
        m = re.search(r'（([^（）]+)）$', sheet_name)
        if m:
            names.append(m.group(1))
    if not names:
        migrator.warn('baby_name_missing', '-', '-',
                      'sheet 名中未找到「（名字）」后缀，baby.name 置空')
        return ''
    if len(set(names)) > 1:
        migrator.warn('baby_name_conflict', '-', '-',
                      '多个 sheet 后缀名不一致，取第一个', raw=','.join(sorted(set(names))))
    return names[0]


def build_backup(exported_at, app_version, now_ms, migrator, baby_name):
    """组装与 src/logic/backup.ts 的 BackupFile **逐字段同形**的备份 dict。

    - appVersion / baby.createdAt / baby.updatedAt / settings 数组 / detail JSON
      字符串等形状约定全部以 backup.ts 为准（见模块头部的说明）；
    - baby.createdAt/updatedAt：源数据没有建档时间，用迁移执行时刻（now_ms）
      ——这是「该档案在导入端何时成立」的语义，不是任何源数据的伪造；
    - 动态自定义类型补全 BackupActivityType 的全部字段（groupKey='custom'、
      sortOrder 从 1000 起排在全部内置类型之后、showOnHome=1 便于导入后补记）；
    - 顶层只保留 schema 里的 11 个键（含 2026-11-24 新增的 countdowns、
      2026-11-25 新增的 notes）：
      generator / source 等溯源信息只进 migration-report.txt，不进备份 JSON
      （BackupFile 没有这些字段）。
    """
    records = sorted(migrator.records, key=lambda r: (r['startedAt'], r['_seq']))
    for i, rec in enumerate(records, 1):
        rec['id'] = 'mig-%06d' % i
        del rec['_seq']
    custom_types = []
    for n, (tid, name) in enumerate(sorted(migrator.custom_types.items())):
        custom_types.append({
            'id': tid,
            'name': name,
            'groupKey': 'custom',
            'iconKey': None,
            'colorKey': None,
            'metricKind': 'count',
            'unit': None,
            'inputSchema': None,
            'sortOrder': 1000 + n,
            'showOnHome': 1,
            'isBuiltin': 0,
            'isEnabled': 1,
            'userModified': 0,
            'isDeleted': 0,
            'createdAt': now_ms,
            'updatedAt': now_ms,
        })
    return {
        'format': 'enen-life-journal-backup',
        'schemaVersion': 1,
        'exportedAt': exported_at,
        'appVersion': app_version,
        'baby': {
            'name': baby_name,
            'gender': None,        # 源数据没有，绝不猜测
            'birthdayDate': None,  # 源数据没有，绝不猜测
            'birthdayTime': None,
            'avatarKey': None,
            'note': '由「宝宝生活记录」导出迁移；性别与出生日期需在 App 中补填',
            'createdAt': now_ms,
            'updatedAt': now_ms,
        },
        'activityTypes': custom_types,
        'records': records,
        'reminders': [],
        'settings': [],
        # 倒数日（2026-11-24 v2）：源数据里没有这类业务内容，恒为空数组。
        # 字段必须存在且为空数组：App 侧 BackupFile 有 countdowns 字段（可缺省），
        # 金标准 tests/golden/backup-min.shape.json 里它是「非空元素形状」，
        # Python 侧按 ALLOW_EMPTY_KEYS 例外与金标准比对（见 test_migrate_...）。
        'countdowns': [],
        # 备忘录（2026-11-25 v3）：源数据里没有这类业务内容，恒为空数组。
        # 字段必须存在且为空数组：App 侧 BackupFile 有 notes 字段（可缺省），
        # 金标准 tests/golden/backup-min.shape.json 里它是「非空元素形状」，
        # Python 侧按 ALLOW_EMPTY_KEYS 例外与金标准比对（见 test_migrate_...）。
        'notes': [],
    }


def assert_output_invariants(records):
    """输出不变量自检（模块头部清单的三条；生成后、写文件前调用）。

    1. 不存在 endedAt 为 null 的记录（App 以 ended_at IS NULL 唯一表示进行中）；
    2. duration 类型记录 endedAt > startedAt；
    3. 非 duration 类型记录 endedAt == startedAt。
    任一不成立抛 ValueError（main 捕获后报错退出，不产出任何文件）。
    """
    problems = []
    for rec in records:
        tid = rec['typeId']
        start, end = rec['startedAt'], rec['endedAt']
        if end is None:
            problems.append('%s (%s): endedAt 为 null（会被 App 判为「进行中」）'
                            % (rec['id'], tid))
        elif tid in DURATION_TYPE_IDS:
            if end <= start:
                problems.append('%s (%s): endedAt(%d) <= startedAt(%d)'
                                % (rec['id'], tid, end, start))
        elif end != start:
            problems.append('%s (%s): endedAt(%d) != startedAt(%d)（非时长类型必须相等）'
                            % (rec['id'], tid, end, start))
    if problems:
        raise ValueError('输出不变量自检失败（共 %d 条违反，前 10 条）：\n%s'
                         % (len(problems), '\n'.join(problems[:10])))


def assert_output_schema(records):
    """产出前逐条校验 detail 键/枚举取值/unit/side 与 App 期望一致（§头部 ⚠ 段）。

    权威定义：APP_EXPECTED_DETAIL_KEYS / APP_EXPECTED_UNIT（src/db/seed.ts 的
    inputSchema 与 unit 列）、APP_ENUM_OPTIONS（src/components/recordSchema.ts
    的 DETAIL_PILL_OPTIONS）、APP_SIDE_VALUES（record.side：left/right/both）。
    校验规则：
      1. detail 键集合 ⊆ 该 typeId 的 inputSchema 键集合（键不多）；
      2. 枚举键（APP_ENUM_OPTIONS）的取值必须在选项集合内（值不越界）；
      3. unit 为 None，或等于该类型的权威单位；amount 非空且类型有单位时
         必须等于该单位（对齐 App 录入行为）；
      4. side 为 None 或 left/right/both。
    任一违反抛 ValueError（main 报错退出，不产出任何文件）——不静默修正、
    不静默丢弃；报错信息带记录 id/typeId/违规内容，供扩展映射表后重跑。
    """
    problems = []
    for rec in records:
        tid = rec['typeId']
        rid = rec.get('id', '?')
        expected_keys = APP_EXPECTED_DETAIL_KEYS.get(tid, frozenset())
        detail = rec.get('detail')
        try:
            obj = json.loads(detail) if detail is not None else {}
        # ⚠ TypeError 也必须接住：detail 若被塞成 dict/list（App 契约要求 JSON
        # 字符串或 null，src/logic/backup.ts 的 isStrOrNull），json.loads 抛的是
        # TypeError——绝不能让它带着无关异常炸出去，更不能静默通过（本函数的
        # 契约是「违反即抛 ValueError，main 报错退出」）。
        except (TypeError, ValueError):
            problems.append('%s (%s): detail 不是合法 JSON 字符串（或不是字符串）' % (rid, tid))
            continue
        if not isinstance(obj, dict):
            problems.append('%s (%s): detail 反序列化后不是对象' % (rid, tid))
            continue
        extra = sorted(set(obj) - expected_keys)
        if extra:
            problems.append('%s (%s): detail 含 schema 外键 %s（inputSchema=%s）'
                            % (rid, tid, extra, sorted(expected_keys)))
        for key, value in obj.items():
            options = APP_ENUM_OPTIONS.get(key)
            if options is not None and value not in options:
                problems.append('%s (%s): detail.%s=%r 不在允许取值 %s 内'
                                % (rid, tid, key, value, list(options)))
        unit = rec.get('unit')
        canonical = APP_EXPECTED_UNIT.get(tid)
        if unit is not None and unit != canonical:
            problems.append('%s (%s): unit=%r 与类型单位 %r 不一致'
                            % (rid, tid, unit, canonical))
        if rec.get('amount') is not None and canonical is not None and unit != canonical:
            problems.append('%s (%s): amount 非空但 unit=%r ≠ 类型单位 %r'
                            % (rid, tid, unit, canonical))
        side = rec.get('side')
        if side is not None and side not in APP_SIDE_VALUES:
            problems.append('%s (%s): side=%r 不在允许取值 %s 内'
                            % (rid, tid, side, sorted(APP_SIDE_VALUES)))
    if problems:
        raise ValueError('输出 detail/unit/side 契约自检失败（共 %d 条违反，前 10 条）：\n%s'
                         % (len(problems), '\n'.join(problems[:10])))


def _fmt_local_ms(ms, tz):
    """epoch 毫秒 → 'YYYY-MM-DD HH:mm:ss'（按迁移时区，供报告人工对照）。"""
    return datetime.fromtimestamp(ms / 1000, tz).strftime('%Y-%m-%d %H:%M:%S')


def build_report(input_name, sha256_hex, tz_text, exported_at, migrator, backup):
    records = backup['records']
    base_counts = {}
    for st in migrator.sheet_stats:
        base_counts[st['base']] = base_counts.get(st['base'], 0) + st['count']
    type_counts = {}
    for rec in records:
        type_counts[rec['typeId']] = type_counts.get(rec['typeId'], 0) + 1

    lines = []
    lines.append('=' * 64)
    lines.append('恩恩数据.xlsx → enen-backup.json 迁移报告')
    lines.append('=' * 64)
    lines.append('## 1. 源信息')
    lines.append('生成时间: %s' % exported_at)
    lines.append('源文件:   %s' % input_name)
    lines.append('sha256:   %s' % sha256_hex)
    lines.append('时区:     %s' % tz_text)
    lines.append('App 版本: %s' % backup.get('appVersion', '?'))
    lines.append('动态自定义类型: %d 个' % len(migrator.custom_types))
    lines.append('')
    lines.append('## 2. 总条数')
    lines.append('%d 条' % len(records))
    lines.append('')
    lines.append('## 3. 按来源 sheet 的条数')
    for st in migrator.sheet_stats:
        lines.append('%5d  %-14s %s'
                     % (st['count'], SHEET_STATUS_LABELS.get(st['status'], st['status']),
                        st['sheet']))
    lines.append('%5d  合计' % sum(st['count'] for st in migrator.sheet_stats))
    lines.append('')
    lines.append('## 4. 按 typeId 的条数')
    for tid, n in sorted(type_counts.items(), key=lambda kv: (-kv[1], kv[0])):
        lines.append('%5d  %s' % (n, tid))
    lines.append('')
    skipped = [st['sheet'] for st in migrator.sheet_stats if st['status'] == 'skipped']
    lines.append('## 5. 跳过的 sheet（仅表头/空表，共 %d 个）' % len(skipped))
    for name in skipped:
        lines.append('- %s' % name)
    others = [st for st in migrator.sheet_stats if st['status'] not in ('ok', 'skipped')]
    if others:
        lines.append('其他未迁出的 sheet:')
        for st in others:
            lines.append('- %s（%s，0 条）'
                         % (st['sheet'], SHEET_STATUS_LABELS.get(st['status'], st['status'])))
    lines.append('')
    lines.append('## 6. Warning（共 %d 条）' % len(migrator.warnings))
    lines.append('行号口径: Excel 行号（表头为第 1 行），可直接与 Excel 打开的文件对照')
    cat_counts = {}
    for w in migrator.warnings:
        cat_counts[w['category']] = cat_counts.get(w['category'], 0) + 1
    for cat, n in sorted(cat_counts.items(), key=lambda kv: (-kv[1], kv[0])):
        lines.append('- %s: %d' % (cat, n))
    lines.append('明细:')
    for w in migrator.warnings:
        loc = w['sheet'] if w['row'] in ('-', None) else '%s 第%s行' % (w['sheet'], w['row'])
        show_raw = w['raw'] != '' or w['category'] in EMPTY_RAW_CATEGORIES
        raw = '｜原始: %r' % w['raw'] if show_raw else ''
        lines.append('[%s] %s: %s%s' % (w['category'], loc, w['reason'], raw))
    lines.append('')
    lines.append('## 7. 校验结论（对账）')
    if EXPECTED_COUNTS:
        all_match = True
        for base in EXPECTED_COUNTS:
            expected = EXPECTED_COUNTS[base]
            actual = base_counts.get(base, 0)
            ok = actual == expected
            all_match = all_match and ok
            if ok:
                lines.append('%s: 实际=%d, 期望=%d → MATCH' % (base, actual, expected))
            else:
                lines.append('%s: MISMATCH(实际=%d, 期望=%d)' % (base, actual, expected))
        total_expected = sum(EXPECTED_COUNTS.values())
        total_actual = len(records)
        total_ok = total_actual == total_expected
        if total_ok:
            lines.append('合计: 实际=%d, 期望=%d → MATCH' % (total_actual, total_expected))
        else:
            lines.append('合计: MISMATCH(实际=%d, 期望=%d)' % (total_actual, total_expected))
        if all_match and total_ok:
            lines.append('结论: 全部 MATCH')
        else:
            lines.append('结论: 存在 MISMATCH，请结合 warning 明细人工核对')
    else:
        lines.append('未配置 EXPECTED_COUNTS，合计迁移 %d 条；请结合上方明细与 warning 核对。' % len(records))

    # ── §8 契约对齐告警（detail 键/枚举、unit、endedAt 覆写）──────────────
    # 较晚确定的 App 侧契约必须回头传播到本脚本（已三次踩坑）。本节把「为
    # 对齐契约而做的有损决策」逐类摊开，绝不静默。
    lines.append('')
    lines.append('## 8. 契约对齐告警（detail 键/枚举、unit、endedAt 覆写）')
    lines.append('权威定义：detail 键集合 = src/db/seed.ts 的 inputSchema；枚举取值 = '
                 'src/components/recordSchema.ts 的 DETAIL_PILL_OPTIONS；'
                 'unit = seed.ts 的 unit 列。')

    # 8.1 非时长记录源带「结束时间」→ 覆写为 startedAt（不变量优先）
    lines.append('')
    lines.append('### 8.1 源「结束时间」被覆写为 startedAt 的非时长记录（共 %d 条）'
                 % len(migrator.overwrites))
    if migrator.overwrites:
        lines.append('理由：非时长类型（volume/count/measure/text）是瞬时事件，'
                     '源里的「结束时间」没有对应语义；App 以「ended_at IS NULL」'
                     '唯一表示进行中（PRD §5 实现约定），保留该值会产生幽灵计时条，'
                     '故覆写为 startedAt。原始值如下，供人工核对。')
    id_by_key = {}
    for rec in backup['records']:
        id_by_key[(rec['typeId'], rec['startedAt'])] = rec['id']
    for ov in migrator.overwrites:
        rid = id_by_key.get((ov['typeId'], ov['startedAt']), '?')
        lines.append('- %s (%s) %s 第%s行: startedAt=%s, 源结束时间=%s（+%.1f 分钟）'
                     ' → 覆写为 endedAt=startedAt=%s'
                     % (rid, ov['typeId'], ov['sheet'], ov['row'],
                        _fmt_local_ms(ov['startedAt'], migrator.tz),
                        _fmt_local_ms(ov['sourceEndedAt'], migrator.tz),
                        (ov['sourceEndedAt'] - ov['startedAt']) / 60000.0,
                        _fmt_local_ms(ov['startedAt'], migrator.tz)))

    # 8.2 schema 外键 statedMinutes 移除（sleep/breastfeed 全部行）
    lines.append('')
    lines.append('### 8.2 detail 键移除：statedMinutes（inputSchema 外键）')
    lines.append('理由：sleep/breastfeed 的 inputSchema 不含 statedMinutes，App 与 CSV '
                 '均不读取该键；时长以时间戳差为权威（规则 4），源「时长/量」列与'
                 '时间差的偏差已由 duration_mismatch / derived_end_time 告警保留。')
    if migrator.stated_minutes_dropped:
        for tid, n in sorted(migrator.stated_minutes_dropped.items()):
            lines.append('- %s: %d 条记录的 detail.statedMinutes 已移除' % (tid, n))
    else:
        lines.append('- 本次无')

    # 8.3 枚举取值/键名映射（已知源词汇 → App 选项；逐条明细见 §6 同名类别）
    lines.append('')
    lines.append('### 8.3 枚举取值与键名映射')
    lines.append('- 大便「描述」量词：量少→少、量中等→中、量多→多'
                 '（amount_ratio_mapped；不在映射表又不在选项里的值会令 '
                 'assert_output_schema 报错退出，绝不静默丢弃）')
    lines.append('- 换尿布「备注」性状词：写入 detail.diaperKind'
                 '（inputSchema 无 consistency 键；note_as_diaper_kind）')
    lines.append('- 名称键：辅食 detail.name → foodName、用药 → drugName、'
                 '疫苗 → vaccineName（CSV「名称」列按这三个键读取）')
    lines.append('- 自定义项目「名称或数值」：AD/铁/钙/DHA/果泥 → detail.dosage；'
                 '其余类型无可承接键，非空即丢弃并告警（custom_value_dropped）')
    lines.append('- unit 规则：amount 非空而源未写单位时按类型缺省单位补记'
                 '（unit_defaulted）；amount 为空则 unit 保持 null'
                 '（与 App 录入行为一致）')
    return '\n'.join(lines) + '\n'


def read_app_version():
    """读 app.json 的 expo.version（备份面向的 App 版本）；读不到返回 None。

    appVersion 不参与解析，但它进了备份 JSON 就要真实——用仓库根目录的
    app.json（scripts/ 的上一级），绝不硬编码版本号。
    """
    app_json = Path(__file__).resolve().parent.parent / 'app.json'
    try:
        data = json.loads(app_json.read_text(encoding='utf-8'))
        version = data['expo']['version']
        if isinstance(version, str) and version:
            return version
    except (OSError, ValueError, KeyError, TypeError):
        pass
    return None


# ---------------------------------------------------------------- 入口

def run(input_path, out_dir, tz_text):
    tz = parse_tz_offset(tz_text)
    path = Path(input_path)
    data = path.read_bytes()
    sha256_hex = hashlib.sha256(data).hexdigest()

    with zipfile.ZipFile(path) as zf:
        shared = read_shared_strings(zf)
        sheets = read_sheet_targets(zf)
        migrator = Migrator(tz)
        for sheet_name, part in sheets:
            rows = read_sheet_rows(zf, part, shared)
            migrator.process_sheet(sheet_name, rows)

    baby_name = extract_baby_name(sheets, migrator)
    migrator.warn('missing_baby_info', '-', '-',
                  '源数据无性别与出生日期，导入后需在 App 中补填（gender/birthdayDate 保持 null）')

    app_version = read_app_version()
    if app_version is None:
        app_version = 'unknown'
        migrator.warn('app_version_missing', '-', '-',
                      '未能读取 app.json 的 expo.version，appVersion 使用占位 "unknown"')

    now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
    exported_at = datetime.now(timezone.utc).isoformat(timespec='seconds')
    backup = build_backup(exported_at, app_version, now_ms, migrator, baby_name)
    # 语义不变量自检（模块头部清单）：任一不成立即在此抛 ValueError，
    # main 报错退出，不写任何输出文件。
    assert_output_invariants(backup['records'])
    # detail 键/枚举取值/unit/side 契约自检（模块头部 ⚠ 段）：同上，报错退出。
    assert_output_schema(backup['records'])
    report = build_report(path.name, sha256_hex, tz_text, exported_at, migrator, backup)

    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    json_path = out / 'enen-backup.json'
    report_path = out / 'migration-report.txt'
    json_path.write_text(json.dumps(backup, ensure_ascii=False, indent=2) + '\n',
                         encoding='utf-8')
    report_path.write_text(report, encoding='utf-8')
    return backup, report, json_path, report_path, migrator


def main(argv=None):
    parser = argparse.ArgumentParser(
        description='把「宝宝生活记录」导出的 恩恩数据.xlsx 迁移为 App 备份 JSON（纯 stdlib）')
    parser.add_argument('input', nargs='?', default='恩恩数据.xlsx',
                        help='源 xlsx 路径（默认 恩恩数据.xlsx）')
    parser.add_argument('--out', default='migration-out', help='输出目录（默认 migration-out）')
    parser.add_argument('--tz-offset', default='+08:00',
                        help='时间解释时区，如 +08:00（默认 +08:00）')
    args = parser.parse_args(argv)
    try:
        backup, _, json_path, report_path, migrator = run(args.input, args.out, args.tz_offset)
    except (OSError, zipfile.BadZipFile, ET.ParseError, ValueError, KeyError) as exc:
        print('迁移失败: %s' % exc, file=sys.stderr)
        return 2
    skipped = sum(1 for st in migrator.sheet_stats if st['status'] == 'skipped')
    print('解析出 %d 条记录；warning %d 条；跳过（仅表头/空表）sheet %d 个'
          % (len(backup['records']), len(migrator.warnings), skipped))
    print('输出: %s' % json_path)
    print('输出: %s' % report_path)
    return 0


if __name__ == '__main__':
    sys.exit(main())
