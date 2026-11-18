#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""WHO 2006 生长标准 → LMS 参数数据管道（纯 Python stdlib，一次性构建）。

从 WHO 官方 xlsx（z-score 表 + 百分位表）提取**官方 L/M/S 列**，产出
src/data/who-lms.ts（TS 模块，供 src/logic/who.ts 使用；不用 JSON + 导入属性，
因为 Metro 不支持 import attributes，会让 App 打包失败），并把三重校验结果
写入 who-raw/report.txt。

xlsx 解析手法与 scripts/migrate_babylife_xlsx.py 保持一致（已验证）：
zipfile + xml.etree.ElementTree；t="s" → sharedStrings 下标；
t="inlineStr" 取 <is>；空单元格不出现在 XML 里，必须用 r="B7" 引用解析列号。

实测表结构（2026-11 下载）：
- z-score 表表头: Month, L, M, S[, SD], SD3neg, SD2neg, SD1neg, SD0, SD1, SD2, SD3
  （wfa 无 SD 列；hcfa/lhfa 多一列 SD = M·S，解析时忽略）
- 百分位表表头: Month, L, M, S[, SD], P01, P1, P3, P5, P10, P15, P25, P50,
  P75, P85, P90, P95, P97, P99, P999（P01=0.1th、P999=99.9th）
- 月龄均为整数月：wfa/hcfa 0..60；lhfa 0-2 段 0..24，2-5 段 24..60（两段都含 24）
- 关键事实：两类表都直接给出官方 L/M/S 列（L/M 约 4 位、S 约 5 位小数），
  且两类表同（指标 × 性别 × 月龄）的 L/M/S 逐格一致（校验 1 实测确认）；
  而 SD*/P* 列的 X 值只有 0~1 位小数（舍入半宽 0.05 量级）。

判据（由数据精度推导，非经验容差）——「逐格精度匹配」：
  用官方 L/M/S 算出的值，四舍五入到该单元格的实际小数位数 d 后，
  必须与表值相同，即 |计算值 − 表值| ≤ 0.5·10^-d + 1e-9。
  等价于「必须能复现官方表到它的固有精度」。
  单元格小数位 d 的判定：原始存储串可能带 IEEE-754 痕迹
  （如 '2.2999999999999998' 实为 2.3、'78' 为整数），故在
  「原串」与「最短往返表示 repr(float)」两者中取小数位较少者——
  两者解析为同一 double，较少的小数位即该值的发布精度。

三重校验（全部报出实际数字；任一不达标 → 不产出数据模块，退出码 2）：
1. L/M/S 一致性：z-score 表与百分位表同（指标 × 性别 × 月龄）的 L/M/S
   逐格相等（|差| ≤ 1e-9）。两个独立发布文件之间的交叉验证。
2. 回代（逐列精度）：对每个 SD*/P* 列，用官方 L/M/S 计算 X
   （z 列直接用列的 z 值；百分位列用 z = Φ⁻¹(p/100)，statistics.NormalDist，
   stdlib），逐格断言上述判据；报出每列最大绝对误差与最差位置。
3. 24 月台阶：lhfa 两段在 24 月龄的 ΔM——WHO 正式做法：<24 月测躺卧身长
   （length）、≥24 月测站立身高（height），台阶不是错误。合理范围 0.3~1.2 cm。

下载策略：who-raw/ 内已存在且校验通过的文件直接复用（保证幂等——重复运行
不因网络侧字节变化而改变产物）；不存在时用 urllib 下载并校验
（HTTP 200、可当 zip 打开、xl/workbook.xml 可解析）。

用法：
    python3 scripts/build_who_lms.py
退出码：0 = 全部校验达标且已写出 TS 模块；2 = 校验未达标（不写文件）。
"""

import hashlib
import json
import math
import re
import statistics
import sys
import urllib.request
import zipfile
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

# ---------------------------------------------------------------- 常量

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / 'who-raw'
OUT_TS = ROOT / 'src' / 'data' / 'who-lms.ts'
REPORT = RAW_DIR / 'report.txt'

PREFIX = ('https://cdn.who.int/media/docs/default-source/child-growth/'
          'child-growth-standards/indicators/')

# (key, url 后缀, 指标, 性别, 段, 表类型) —— URL 为 2026-11 实测可用值
DOWNLOADS = [
    ('wfa_boys_z',      'weight-for-age/wfa_boys_0-to-5-years_zscores.xlsx', 'weight_for_age', 'boy', '0_5', 'z'),
    ('wfa_girls_z',     'weight-for-age/wfa_girls_0-to-5-years_zscores.xlsx', 'weight_for_age', 'girl', '0_5', 'z'),
    ('hcfa_boys_z',     'head-circumference-for-age/hcfa-boys-0-5-zscores.xlsx', 'head_circumference_for_age', 'boy', '0_5', 'z'),
    ('hcfa_girls_z',    'head-circumference-for-age/hcfa-girls-0-5-zscores.xlsx', 'head_circumference_for_age', 'girl', '0_5', 'z'),
    ('lhfa_boys_0_2_z', 'length-height-for-age/lhfa_boys_0-to-2-years_zscores.xlsx', 'height_for_age', 'boy', '0_2', 'z'),
    ('lhfa_boys_2_5_z', 'length-height-for-age/lhfa_boys_2-to-5-years_zscores.xlsx', 'height_for_age', 'boy', '2_5', 'z'),
    ('lhfa_girls_0_2_z', 'length-height-for-age/lhfa_girls_0-to-2-years_zscores.xlsx', 'height_for_age', 'girl', '0_2', 'z'),
    ('lhfa_girls_2_5_z', 'length-height-for-age/lhfa_girls_2-to-5-years_zscores.xlsx', 'height_for_age', 'girl', '2_5', 'z'),
    ('wfa_boys_p',      'weight-for-age/tab_wfa_boys_p_0_5.xlsx', 'weight_for_age', 'boy', '0_5', 'p'),
    ('wfa_girls_p',     'weight-for-age/tab_wfa_girls_p_0_5.xlsx', 'weight_for_age', 'girl', '0_5', 'p'),
    ('hcfa_boys_p',     'head-circumference-for-age/tab_hcfa_boys_p_0_5.xlsx', 'head_circumference_for_age', 'boy', '0_5', 'p'),
    ('hcfa_girls_p',    'head-circumference-for-age/tab_hcfa_girls_p_0_5.xlsx', 'head_circumference_for_age', 'girl', '0_5', 'p'),
    ('lhfa_boys_0_2_p', 'length-height-for-age/tab_lhfa_boys_p_0_2.xlsx', 'height_for_age', 'boy', '0_2', 'p'),
    ('lhfa_boys_2_5_p', 'length-height-for-age/tab_lhfa_boys_p_2_5.xlsx', 'height_for_age', 'boy', '2_5', 'p'),
    ('lhfa_girls_0_2_p', 'length-height-for-age/tab_lhfa_girls_p_0_2.xlsx', 'height_for_age', 'girl', '0_2', 'p'),
    ('lhfa_girls_2_5_p', 'length-height-for-age/tab_lhfa_girls_p_2_5.xlsx', 'height_for_age', 'girl', '2_5', 'p'),
]

# 各段预期的整数月覆盖（解析后逐一校验）
EXPECTED_MONTHS = {'0_5': (0, 60), '0_2': (0, 24), '2_5': (24, 60)}

# z-score 表的 z 列名 → z 值（实测表头动态匹配；'SD' 列 = M·S，忽略）
Z_COLUMNS = {'SD3neg': -3, 'SD2neg': -2, 'SD1neg': -1,
             'SD0': 0, 'SD1': 1, 'SD2': 2, 'SD3': 3}

# 百分位列名 → 百分位数值（实测表头全集；WHO 惯例仅 P01=0.1th、P999=99.9th
# 带小数，其余为整数。显式映射、遇到未知列名硬报错，不做猜测式解析）
PERCENTILE_COLUMNS = {'P01': 0.1, 'P1': 1, 'P3': 3, 'P5': 5, 'P10': 10,
                      'P15': 15, 'P25': 25, 'P50': 50, 'P75': 75, 'P85': 85,
                      'P90': 90, 'P95': 95, 'P97': 97, 'P99': 99, 'P999': 99.9}
_P_RE = re.compile(r'P(\d+)')

# 判据公式里的 epsilon（浮点比较保护，任务规定值）
PRECISION_EPS = 1e-9
# 校验 1 的容差：两个独立文件里同格 L/M/S 视为相等
LMS_MATCH_TOL = 1e-9
# 校验 3 台阶合理范围（与 tests/who.test.ts 的断言口径一致）
STEP_MIN, STEP_MAX = 0.3, 1.2

INDICATORS = ('weight_for_age', 'head_circumference_for_age', 'height_for_age')


def percentile_from_header(name):
    if name in PERCENTILE_COLUMNS:
        return PERCENTILE_COLUMNS[name]
    if _P_RE.fullmatch(name):
        raise ValueError('未知的百分位列名 %r（已知全集：%s）；'
                         '请核对 WHO 表结构后更新 PERCENTILE_COLUMNS'
                         % (name, sorted(PERCENTILE_COLUMNS)))
    return None


# ---------------------------------------------------------------- OOXML 读取
# （与 scripts/migrate_babylife_xlsx.py 相同的已验证手法）

MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'


def _m(tag):
    return '{%s}%s' % (MAIN_NS, tag)


def column_index_from_ref(ref):
    """'A1'→0、'AA1'→26；非法引用抛 ValueError。"""
    m = re.fullmatch(r'([A-Za-z]+)(\d+)', ref or '')
    if not m:
        raise ValueError('非法单元格引用: %r' % (ref,))
    col = 0
    for ch in m.group(1).upper():
        col = col * 26 + (ord(ch) - ord('A') + 1)
    return col - 1


def _collect_t_text(el):
    """拼接元素下的 <t> 文本（直接子节点 <t> 与 <r><t>）。"""
    parts = []
    for child in el:
        if child.tag == _m('t'):
            parts.append(child.text or '')
        elif child.tag == _m('r'):
            for t in child.findall(_m('t')):
                parts.append(t.text or '')
    return ''.join(parts)


def read_shared_strings(zf):
    if 'xl/sharedStrings.xml' not in zf.namelist():
        return []
    root = ET.fromstring(zf.read('xl/sharedStrings.xml'))
    return [_collect_t_text(si) for si in root.iter(_m('si'))]


def _resolve_part(target):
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
            raise ValueError('sheet %r 缺少关系映射' % (name,))
        sheets.append((name, _resolve_part(target)))
    return sheets


def _cell_text(c, shared):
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
        return shared[int(idx_text)]
    return raw


def read_sheet_rows(zf, part, shared):
    """[(行号, {列号: 原始文本})]，列号一律从 r="B7" 引用解析。"""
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


# ---------------------------------------------------------------- 下载与校验

def validate_xlsx(path):
    """能当 zip 打开，且 xl/workbook.xml 可解析；否则抛异常。"""
    with zipfile.ZipFile(path) as zf:
        ET.fromstring(zf.read('xl/workbook.xml'))


def fetch_all():
    """下载（带缓存）全部文件 → {key: (path, sha256)}。缓存命中也要过校验。"""
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    fetched = {}
    for key, suffix, _ind, _sex, _seg, _kind in DOWNLOADS:
        path = RAW_DIR / Path(suffix).name
        if path.exists():
            validate_xlsx(path)
            print('cache  %s' % key)
        else:
            req = urllib.request.Request(
                PREFIX + suffix,
                headers={'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) '
                                       'AppleWebKit/537.36 (KHTML, like Gecko) '
                                       'Chrome/124.0 Safari/537.36'})
            with urllib.request.urlopen(req, timeout=60) as resp:
                if resp.status != 200:
                    raise OSError('%s → HTTP %s' % (suffix, resp.status))
                data = resp.read()
            path.write_bytes(data)
            validate_xlsx(path)
            print('fetch   %s (%d bytes)' % (key, len(data)))
        fetched[key] = (path, hashlib.sha256(path.read_bytes()).hexdigest())
    return fetched


# ---------------------------------------------------------------- 表解析

def decimal_places(raw):
    """单元格数值的有效小数位数 d（判据公式的输入）。

    原始存储串可能带 IEEE-754 痕迹（'2.2999999999999998' 实为 2.3、
    '3.5069999999999997E-2' 实为 0.03507），故在「原串」与「最短往返表示
    repr(float)」两者中取小数位较少者——两者解析为同一 double，
    较少的小数位即该值的发布精度。指数形式经 Decimal 展开计数。
    """
    text = str(raw).strip()
    if not text:
        raise ValueError('空单元格无数值，无法判定小数位')
    x = float(text)
    best = None
    for s in (text, repr(x)):
        exp = Decimal(s).as_tuple().exponent
        d = max(0, -exp)
        if best is None or d < best:
            best = d
    return best


def parse_table(path, kind):
    """解析一张 WHO 表 → {'headers','values','ignored','rows'}。

    rows: [{'month','L','M','S','x': {z 或 p: (X, d)}}]，按月龄升序；
    X 为数值、d 为该单元格的有效小数位数（decimal_places）。
    表头按「规整后的名字」匹配（实测 2-5 段文件 'M       ' 带尾随空格）；
    未识别的列（如 SD = M·S）忽略但记录在 ignored。
    """
    with zipfile.ZipFile(path) as zf:
        sheets = read_sheet_targets(zf)
        if len(sheets) != 1:
            raise ValueError('%s: 期望 1 个 sheet，实际 %d 个' % (path.name, len(sheets)))
        shared = read_shared_strings(zf)
        raw_rows = read_sheet_rows(zf, sheets[0][1], shared)
    if not raw_rows:
        raise ValueError('%s: 空表' % path.name)

    header_row_num, header_cells = raw_rows[0]
    header_map = {}   # 列号 → 规整表头名
    for col, raw in header_cells.items():
        name = (raw or '').strip()
        if name:
            header_map[col] = name
    col_of = {}
    for col in sorted(header_map):
        name = header_map[col]
        if name in col_of:
            raise ValueError('%s: 表头重复 %r' % (path.name, name))
        col_of[name] = col

    for required in ('Month', 'L', 'M', 'S'):
        if required not in col_of:
            raise ValueError('%s: 缺少必需列 %r（表头=%s）'
                             % (path.name, required, sorted(header_map.values())))
    if kind == 'z':
        columns = {name: Z_COLUMNS[name] for name in Z_COLUMNS if name in col_of}
        if 'SD0' not in columns:
            raise ValueError('%s: 缺少 z=0 列 SD0（表头=%s）'
                             % (path.name, sorted(header_map.values())))
        if len(columns) < 5:
            raise ValueError('%s: z 列不足（%s）' % (path.name, sorted(columns)))
    else:
        columns = {}
        for name in sorted(header_map.values()):
            p = percentile_from_header(name)
            if p is not None:
                columns[name] = p
        if not columns:
            raise ValueError('%s: 未找到任何百分位列' % path.name)

    ignored = sorted(set(header_map.values()) - {'Month', 'L', 'M', 'S'} - set(columns))
    rows = []
    for rownum, cells in raw_rows[1:]:
        def cell(name):
            raw = str(cells.get(col_of[name], '')).strip()
            if not raw:
                raise ValueError('%s 第%d行: %r 为空' % (path.name, rownum, name))
            return raw
        month_f = float(cell('Month'))
        month = int(round(month_f))
        if abs(month_f - month) > 1e-9:
            raise ValueError('%s 第%d行: 月龄非整数 %r' % (path.name, rownum, month_f))
        x = {}
        for name, value in columns.items():
            xv = float(cell(name))
            if xv <= 0:
                raise ValueError('%s 第%d行: 列 %r X 值非正 %r'
                                 % (path.name, rownum, name, xv))
            x[value] = (xv, decimal_places(cell(name)), name)
        rows.append({'month': month, 'L': float(cell('L')), 'M': float(cell('M')),
                     'S': float(cell('S')), 'x': x})
    months = [r['month'] for r in rows]
    if months != sorted(months) or len(set(months)) != len(months):
        raise ValueError('%s: 月龄未按升序去重' % path.name)
    return {'headers': sorted(header_map.values()), 'values': sorted(columns.values()),
            'ignored': ignored, 'rows': rows}


# ---------------------------------------------------------------- LMS 计算

def lms_x(L, M, S, z):
    """X(z) = M·(1 + L·S·z)^(1/L)；L≈0 时退化为指数形式。

    与 src/logic/who.ts 的 xFromZ 同式（log1p 形式，小 |L| 数值稳定）。
    """
    if abs(L) < 1e-9:
        return M * math.exp(S * z)
    t = L * S * z
    if t <= -1.0:
        raise ValueError('LMS 域外: 1+L·S·z=%r (L=%r S=%r z=%r)' % (1 + t, L, S, z))
    return M * math.exp(math.log1p(t) / L)


# ---------------------------------------------------------------- 三重校验

def _meta(key):
    for k, _suffix, indicator, sex, _segment, _kind in DOWNLOADS:
        if k == key:
            return indicator, sex
    raise KeyError(key)


def check_lms_consistency(tables):
    """校验 1：z 表与 p 表同（指标 × 性别 × 月龄）的官方 L/M/S 逐格相等。

    返回 (最大绝对差, 比较的单元格数)。
    """
    worst = 0.0
    n = 0
    for key, _suffix, _indicator, _sex, _segment, kind in DOWNLOADS:
        if kind != 'p':
            continue
        z_key = key[:-1] + 'z'          # 'xxx_p' → 'xxx_z'
        z_rows = {r['month']: r for r in tables[z_key]['rows']}
        for row in tables[key]['rows']:
            zrow = z_rows.get(row['month'])
            if zrow is None:
                raise ValueError('百分位表 %s 月龄 %d 在 z 表中缺失' % (key, row['month']))
            for a in ('L', 'M', 'S'):
                diff = abs(zrow[a] - row[a])
                worst = max(worst, diff)
                n += 1
                if diff > LMS_MATCH_TOL:
                    raise ValueError('%s/%s 月龄 %d: %s 列不一致（%r vs %r，|差|=%g > %g）'
                                     % (key, z_key, row['month'], a,
                                        zrow[a], row[a], diff, LMS_MATCH_TOL))
    return worst, n


def check_column_precision(tables):
    """校验 2（回代，逐格精度判据）：官方 L/M/S 算 X，逐格断言
    |计算值 − 表值| ≤ 0.5·10^-d + 1e-9（d = 该格有效小数位）。

    z 列直接用列的 z 值；百分位列用 z = Φ⁻¹(p/100)（statistics.NormalDist）。
    返回 (逐列统计, 全局最差, 通过格数, 失败格数, 小数位分布)；
    逐列统计: {列名: {'n','max_err','where'}}，where=(指标, 性别, 月龄)。
    全局最差: (err, 列名, 指标, 性别, 月龄)。
    """
    per_col = {}
    overall = (0.0, None)
    n_pass = 0
    n_fail = 0
    d_dist = {}
    nd = statistics.NormalDist()
    for key, _suffix, _indicator0, _sex0, _segment, kind in DOWNLOADS:
        indicator, sex = _meta(key)
        for row in tables[key]['rows']:
            for value, (xv, d, name) in sorted(row['x'].items()):
                if kind == 'z':
                    z = value
                else:
                    z = nd.inv_cdf(value / 100.0)
                err = abs(lms_x(row['L'], row['M'], row['S'], z) - xv)
                bound = 0.5 * 10 ** (-d) + PRECISION_EPS
                ok = err <= bound
                if ok:
                    n_pass += 1
                else:
                    n_fail += 1
                d_dist[d] = d_dist.get(d, 0) + 1
                col = per_col.setdefault(name, {'n': 0, 'max_err': 0.0,
                                                'where': None, 'n_fail': 0})
                col['n'] += 1
                col['n_fail'] += 0 if ok else 1
                if err > col['max_err']:
                    col['max_err'] = err
                    col['where'] = (indicator, sex, row['month'])
                if err > overall[0]:
                    overall = (err, name, indicator, sex, row['month'])
    return per_col, overall, n_pass, n_fail, d_dist


def check_24m_step(tables):
    """校验 3（连续性）：lhfa 两段在 24 月龄的台阶（<24 躺卧身长 / ≥24 站立身高）。

    用官方 M 列计算 ΔM = M(2-5 段, 24) − M(0-2 段, 24)。
    """
    out = {}
    for sex in ('boy', 'girl'):
        r02 = {r['month']: r for r in tables['lhfa_%ss_0_2_z' % sex]['rows']}
        r25 = {r['month']: r for r in tables['lhfa_%ss_2_5_z' % sex]['rows']}
        if 24 not in r02 or 24 not in r25:
            raise ValueError('lhfa %s: 两段未在 24 月龄重叠' % sex)
        out[sex] = {'dM': r25[24]['M'] - r02[24]['M'],
                    'M_low': r02[24]['M'], 'M_high': r25[24]['M']}
    return out


# ---------------------------------------------------------------- 产物组装

def series(rows):
    return {'ages': [r['month'] for r in rows],
            'L': [r['L'] for r in rows],
            'M': [r['M'] for r in rows],
            'S': [r['S'] for r in rows]}


def collect(indicator, sex, tables):
    """单（指标 × 性别）的数据：统一为 {segments: [...]}。

    单一表（wfa/hcfa，覆盖 0..60 月）就是只有一段（minAge 0, maxAge 60）；
    lhfa 是 0..24 / 24..60 两段。统一形状让 src/logic/who.ts 只需一套段逻辑。
    """
    segs = [(segment, k) for k, _s, i, x, segment, kind in DOWNLOADS
            if i == indicator and x == sex and kind == 'z']
    if not segs:
        raise ValueError('没有 %s/%s 的 z 表' % (indicator, sex))
    out = []
    for segment, key in sorted(segs):
        lo, hi = EXPECTED_MONTHS[segment]
        seg = series(tables[key]['rows'])
        seg['minAge'] = lo
        seg['maxAge'] = hi
        out.append(seg)
    return {'segments': out}


# TS 模块的类型声明（与 src/logic/who.ts 的导入严格对应）。
# 注意：WHO_LMS 必须是显式类型标注，绝不能用 as const——那会让 TS 推断出
# 巨大的字面量类型，拖慢编译。
TS_HEADER = '''/** 由 scripts/build_who_lms.py 生成，请勿手改。数据来源：WHO Child Growth Standards (2006)。 */

export interface WhoLmsSource {
  standard: string;
  attribution: string;
  generatedAt: string;
  inputs: ReadonlyArray<{ url: string; sha256: string; lmsSource: string }>;
}

export interface LmsSeries {
  ages: readonly number[];
  L: readonly number[];
  M: readonly number[];
  S: readonly number[];
}

export interface LmsSegment extends LmsSeries {
  minAge: number;
  maxAge: number;
}

export interface SexLms {
  boy: { segments: readonly LmsSegment[] };
  girl: { segments: readonly LmsSegment[] };
}

export interface WhoLmsData {
  source: WhoLmsSource;
  indicators: {
    weight_for_age: SexLms;
    head_circumference_for_age: SexLms;
    height_for_age: SexLms;
  };
}

'''


def build_ts(tables, inputs):
    """组装并序列化 TS 数据模块（仅在全部校验通过时调用）。

    数据体直接用 json.dumps 序列化（JSON 对象字面量是合法的 TS 对象字面量），
    float 走 repr 最短往返表示，同一输入字节级可复现（幂等）；
    generatedAt 是唯一的可变字段。
    """
    data = {
        'source': {
            'standard': 'WHO Child Growth Standards (2006)',
            'attribution': ('Data source: World Health Organization. '
                            'WHO Child Growth Standards, 2006. '
                            'https://www.who.int/tools/child-growth-standards'),
            'generatedAt': datetime.now(timezone.utc).isoformat(timespec='seconds'),
            'inputs': [{'url': PREFIX + suffix,
                        'sha256': inputs[key][1],
                        'lmsSource': 'official L/M/S columns of the WHO table'}
                       for key, suffix, *_ in DOWNLOADS],
        },
        'indicators': {ind: {sex: collect(ind, sex, tables)
                             for sex in ('boy', 'girl')}
                       for ind in INDICATORS},
    }
    return TS_HEADER + 'export const WHO_LMS: WhoLmsData = ' \
        + json.dumps(data, ensure_ascii=False, indent=1) + ';\n'


# ---------------------------------------------------------------- 报告

def build_report(inputs, tables, lms_check, col_check, cont):
    (lms_max_diff, lms_n) = lms_check
    per_col, overall, n_pass, n_fail, d_dist = col_check
    lines = []
    ap = lines.append
    ap('=' * 72)
    ap('WHO 2006 生长标准 LMS 数据管道 — 三重校验报告')
    ap('=' * 72)
    ap('生成时间: %s' % datetime.now(timezone.utc).isoformat(timespec='seconds'))
    ap('方法: 直接采用表内官方 L/M/S 列（WHO 原始发布参数，两类表各自自带）。')
    ap('')
    ap('## 0. 结论')
    gate_ok = (lms_max_diff <= LMS_MATCH_TOL and n_fail == 0
               and all(STEP_MIN <= abs(d['dM']) <= STEP_MAX for d in cont.values()))
    if gate_ok:
        ap('三重校验全部达标，TS 数据模块已产出（src/data/who-lms.ts）。')
    else:
        ap('校验未达标，未产出数据模块（证据见下文）。')
    ap('')
    ap('## 1. 关键事实（实测）')
    ap('- 两类表（z-score 表、百分位表）都自带官方 L/M/S 列，且同')
    ap('  （指标 × 性别 × 月龄）逐格一致（校验 1：最大绝对差 %.3g，%d 格）。'
       % (lms_max_diff, lms_n))
    ap('- SD*/P* 列的 X 值有效精度为 0~1 位小数（舍入半宽 0.05 量级）；')
    ap('  单元格存储串可能带 IEEE-754 痕迹（如 2.2999999999999998 ≡ 2.3），')
    ap('  小数位 d 按「原串 vs 最短往返表示取较少者」判定。')
    ap('- 因此判定标准为逐格精度匹配：|计算值 − 表值| ≤ 0.5·10^-d + 1e-9，')
    ap('  即「必须能复现官方表到它的固有精度」。')
    ap('')
    ap('## 2. 输入文件（16 个，URL + sha256）')
    for key, suffix, *_ in DOWNLOADS:
        ap('- %-18s %s' % (key, PREFIX + suffix))
        ap('    sha256=%s' % inputs[key][1])
    ap('')
    ap('## 3. 表结构与月龄覆盖')
    for key, _suffix, _ind, _sex, segment, _kind in DOWNLOADS:
        t = tables[key]
        lo, hi = EXPECTED_MONTHS[segment]
        got = (t['rows'][0]['month'], t['rows'][-1]['month'])
        ok = got == (lo, hi) and len(t['rows']) == hi - lo + 1
        ap('- %-18s 月龄 %d..%d（%d 行）%s 忽略列=%s 数值列=%s'
           % (key, got[0], got[1], len(t['rows']),
              'OK' if ok else '异常：预期 %d..%d' % (lo, hi),
              t['ignored'] or '无', t['values']))
    ap('')
    ap('## 4. 校验 1：L/M/S 一致性（z 表 vs 百分位表，容差 ≤ %g）' % LMS_MATCH_TOL)
    ap('- 比较 %d 组（指标 × 性别 × 月龄 × {L,M,S}）单元格；最大绝对差 %.3g → %s'
       % (lms_n, lms_max_diff,
          '达标' if lms_max_diff <= LMS_MATCH_TOL else '未达标'))
    ap('')
    ap('## 5. 校验 2：回代逐格精度（|计算值 − 表值| ≤ 0.5·10^-d + 1e-9）')
    ap('小数位分布: %s（d=0 的格子判据半宽 0.5，d=1 为 0.05）'
       % ', '.join('d=%d: %d 格' % (d, c) for d, c in sorted(d_dist.items())))
    ap('')
    ap('逐列最大绝对误差（列名 | 格数 | 失败格数 | 最大误差 | 最差位置）:')
    for name in sorted(per_col, key=lambda s: (s.startswith('P'), s)):
        c = per_col[name]
        ind, sex, month = c['where']
        ap('  %-7s n=%-5d fail=%-3d max|ΔX|=%-9.5f @ %s/%s/月%d'
           % (name, c['n'], c['n_fail'], c['max_err'], ind, sex, month))
    e, name, ind, sex, month = overall
    ap('')
    ap('全局最大绝对误差 %.5f @ 列 %s（%s/%s 月龄 %d）；'
       '通过 %d 格、失败 %d 格 → %s'
       % (e, name, ind, sex, month, n_pass, n_fail,
          '达标' if n_fail == 0 else '未达标'))
    ap('')
    ap('## 6. 校验 3：lhfa 24 月龄台阶')
    ap('背景：WHO 正式做法——<24 月测躺卧身长（length），≥24 月测站立身高')
    ap('（height），两段在 24 月处的台阶不是错误；合理范围 %.1f~%.1f cm。'
       % (STEP_MIN, STEP_MAX))
    for sex in sorted(cont):
        d = cont[sex]
        ok = STEP_MIN <= abs(d['dM']) <= STEP_MAX
        ap('- %s: M(0-2 段, 24)=%.4f cm, M(2-5 段, 24)=%.4f cm → '
           'ΔM=%+.4f cm → %s'
           % (sex, d['M_low'], d['M_high'], d['dM'],
              '达标（合理范围内）' if ok else '未达标'))
    ap('')
    return '\n'.join(lines) + '\n'


# ---------------------------------------------------------------- 入口

def main():
    inputs = fetch_all()
    tables = {}
    for key, _suffix, _ind, _sex, _seg, kind in DOWNLOADS:
        tables[key] = parse_table(inputs[key][0], kind)

    lms_check = check_lms_consistency(tables)
    col_check = check_column_precision(tables)
    cont = check_24m_step(tables)

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(
        build_report(inputs, tables, lms_check, col_check, cont), encoding='utf-8')
    print('报告: %s' % REPORT)

    gate_ok = True
    lms_max_diff, lms_n = lms_check
    if lms_max_diff > LMS_MATCH_TOL:
        gate_ok = False
        print('BLOCKED: 校验 1（L/M/S 一致性）最大绝对差 %.3g > %g（%d 格）'
              % (lms_max_diff, LMS_MATCH_TOL, lms_n), file=sys.stderr)
    per_col, overall, n_pass, n_fail, d_dist = col_check
    if n_fail:
        gate_ok = False
        e, name, ind, sex, month = overall
        print('BLOCKED: 校验 2（回代逐格精度）失败 %d/%d 格；全局最大误差 %.5f '
              '@ 列 %s（%s/%s 月龄 %d）' % (n_fail, n_pass + n_fail, e, name, ind, sex, month),
              file=sys.stderr)
    for sex, d in cont.items():
        if not (STEP_MIN <= abs(d['dM']) <= STEP_MAX):
            gate_ok = False
            print('BLOCKED: 校验 3（24 月台阶）%s ΔM=%+.4f cm 不在 %.1f~%.1f cm'
                  % (sex, d['dM'], STEP_MIN, STEP_MAX), file=sys.stderr)

    if not gate_ok:
        print('按任务要求不产出数据模块；完整证据见 %s' % REPORT, file=sys.stderr)
        return 2

    print('校验 1（L/M/S 一致性）: 最大绝对差 %.3g（%d 格，容差 %g）→ 达标'
          % (lms_max_diff, lms_n, LMS_MATCH_TOL))
    e, name, ind, sex, month = overall
    print('校验 2（回代逐格精度）: %d 格全部通过；全局最大绝对误差 %.5f '
          '@ 列 %s（%s/%s 月龄 %d）' % (n_pass, e, name, ind, sex, month))
    for sex in sorted(cont):
        print('校验 3（24 月台阶 ΔM）: %s %+.4f cm' % (sex, cont[sex]['dM']))

    ts_text = build_ts(tables, inputs)
    OUT_TS.parent.mkdir(parents=True, exist_ok=True)
    OUT_TS.write_text(ts_text, encoding='utf-8')
    print('TS: %s (%d bytes)' % (OUT_TS, OUT_TS.stat().st_size))
    return 0


if __name__ == '__main__':
    sys.exit(main())
