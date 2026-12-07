"""Çevrimdışı çalışan saf Python QR Kod (ISO/IEC 18004) SVG üreteci.

Harici bir paket veya internet erişimi gerektirmeden hayvan küpe QR kodlarını
tarayıcı ve mobil kameralarla okunabilir vektörel SVG olarak üretir.
"""

from __future__ import annotations

# GF(256) üstel ve logaritmik tablolar (ilkel polinom 0x11D)
_EXP = [0] * 512
_LOG = [0] * 256
_x = 1
for _i in range(255):
    _EXP[_i] = _x
    _LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _EXP[_i] = _EXP[_i - 255]

# Sürüm 1..4 (ECC Düzeyi M) veri kapasiteleri (byte modunda maksimum karakter)
# (version, total_codewords, data_codewords, ec_codewords_per_block, align_positions)
_VERSIONS = [
    (1, 26, 16, 10, []),
    (2, 44, 28, 16, [6, 18]),
    (3, 70, 44, 26, [6, 22]),
    (4, 100, 64, 18, [6, 26]),  # v4-M: 2 blok x (32 data + 18 ec)
]


def _gf_mul(a: int, b: int) -> int:
    if a == 0 or b == 0:
        return 0
    return _EXP[_LOG[a] + _LOG[b]]


def _rs_generator_poly(degree: int) -> list[int]:
    poly = [1]
    for i in range(degree):
        next_poly = [0] * (len(poly) + 1)
        factor = _EXP[i]
        for j, coeff in enumerate(poly):
            next_poly[j] ^= coeff
            next_poly[j + 1] ^= _gf_mul(coeff, factor)
        poly = next_poly
    return poly


def _rs_encode(data: list[int], ec_count: int) -> list[int]:
    gen = _rs_generator_poly(ec_count)
    res = list(data) + [0] * ec_count
    for i in range(len(data)):
        coef = res[i]
        if coef != 0:
            for j in range(1, len(gen)):
                res[i + j] ^= _gf_mul(gen[j], coef)
    return res[len(data) :]


def _select_version(byte_len: int) -> tuple[int, int, int, int, list[int]]:
    # Byte modu: 4 bit mod + 8 bit uzunluk + veri + 4 bit sonlandırıcı => +2 byte pay
    for spec in _VERSIONS:
        _, _, data_cw, _, _ = spec
        if byte_len + 2 <= data_cw:
            return spec
    return _VERSIONS[-1]


def _build_codewords(payload: bytes) -> tuple[int, list[int], list[int]]:
    version, _, data_cw, ec_cw, align = _select_version(len(payload))
    # Byte modu sınırı içinde kırp
    max_bytes = data_cw - 2
    payload = payload[:max_bytes]

    bits: list[int] = []

    def add_bits(val: int, length: int) -> None:
        for shift in range(length - 1, -1, -1):
            bits.append((val >> shift) & 1)

    add_bits(0b0100, 4)  # Byte mode
    add_bits(len(payload), 8)
    for b in payload:
        add_bits(b, 8)

    # Sonlandırıcı ve byte hizalama
    max_bits = data_cw * 8
    term = min(4, max_bits - len(bits))
    add_bits(0, term)
    while len(bits) % 8 != 0:
        bits.append(0)

    pad_bytes = [0xEC, 0x11]
    pad_idx = 0
    while len(bits) < max_bits:
        add_bits(pad_bytes[pad_idx % 2], 8)
        pad_idx += 1

    data_bytes = [
        sum(bits[i + b] << (7 - b) for b in range(8))
        for i in range(0, len(bits), 8)
    ]

    if version == 4:
        # v4-M: 2 eşit blok (her biri 32 veri + 18 EC)
        b1, b2 = data_bytes[:32], data_bytes[32:64]
        ec1, ec2 = _rs_encode(b1, ec_cw), _rs_encode(b2, ec_cw)
        interleaved = []
        for i in range(32):
            interleaved.extend([b1[i], b2[i]])
        for i in range(ec_cw):
            interleaved.extend([ec1[i], ec2[i]])
        return version, interleaved, align

    ec_bytes = _rs_encode(data_bytes, ec_cw)
    return version, data_bytes + ec_bytes, align


def _place_finder(grid: list[list[int | None]], row: int, col: int) -> None:
    size = len(grid)
    for r in range(-1, 8):
        for c in range(-1, 8):
            rr, cc = row + r, col + c
            if 0 <= rr < size and 0 <= cc < size:
                if 0 <= r <= 6 and 0 <= c <= 6:
                    is_dark = (
                        r in (0, 6)
                        or c in (0, 6)
                        or (2 <= r <= 4 and 2 <= c <= 4)
                    )
                    grid[rr][cc] = 1 if is_dark else 0
                else:
                    grid[rr][cc] = 0


def _place_alignment(grid: list[list[int | None]], row: int, col: int) -> None:
    for r in range(-2, 3):
        for c in range(-2, 3):
            is_dark = max(abs(r), abs(c)) in (0, 2)
            grid[row + r][col + c] = 1 if is_dark else 0


def _compute_format_bits(ecc_level_bits: int, mask_id: int) -> int:
    data = (ecc_level_bits << 3) | mask_id
    rem = data << 10
    poly = 0b10100110111
    for i in range(14, 9, -1):
        if rem & (1 << i):
            rem ^= poly << (i - 10)
    raw = (data << 10) | rem
    return raw ^ 0b101010000010010


def generate_qr_matrix(text: str) -> list[list[int]]:
    """Verilen metin için QR kod siyah/beyaz modül matrisi (1/0) üretir."""
    version, codewords, align_pos = _build_codewords(text.encode("utf-8"))
    size = 17 + 4 * version
    grid: list[list[int | None]] = [[None] * size for _ in range(size)]
    reserved: list[list[bool]] = [[False] * size for _ in range(size)]

    def mark_reserved_from_grid() -> None:
        for r in range(size):
            for c in range(size):
                if grid[r][c] is not None:
                    reserved[r][c] = True

    _place_finder(grid, 0, 0)
    _place_finder(grid, 0, size - 7)
    _place_finder(grid, size - 7, 0)

    # Hizalama desenleri
    for r in align_pos:
        for c in align_pos:
            if (r == 6 and c == 6) or (r == 6 and c == size - 7) or (
                r == size - 7 and c == 6
            ):
                continue
            _place_alignment(grid, r, c)

    # Zamanlama çizgileri
    for i in range(8, size - 8):
        val = 1 if i % 2 == 0 else 0
        if grid[6][i] is None:
            grid[6][i] = val
        if grid[i][6] is None:
            grid[i][6] = val

    # Karanlık modül
    grid[size - 8][8] = 1
    mark_reserved_from_grid()

    # Format bilgisi alanlarını rezerve et
    for i in range(9):
        if i != 6:
            reserved[8][i] = True
            reserved[i][8] = True
    for i in range(8):
        reserved[8][size - 1 - i] = True
        reserved[size - 1 - i][8] = True

    # Veri bitlerini zikzak yerleştir
    bit_stream: list[int] = []
    for cw in codewords:
        for shift in range(7, -1, -1):
            bit_stream.append((cw >> shift) & 1)

    bit_idx = 0
    upward = True
    col = size - 1
    while col > 0:
        if col == 6:
            col -= 1
        rows = range(size - 1, -1, -1) if upward else range(size)
        for row in rows:
            for dc in (0, -1):
                cc = col + dc
                if not reserved[row][cc]:
                    bit = bit_stream[bit_idx] if bit_idx < len(bit_stream) else 0
                    bit_idx += 1
                    # Maske 0: (row + cc) % 2 == 0
                    if (row + cc) % 2 == 0:
                        bit ^= 1
                    grid[row][cc] = bit
        upward = not upward
        col -= 2

    # Format bilgisini yaz (ECC M = 0b00, Mask 0 = 0b000)
    fmt = _compute_format_bits(0b00, 0)
    fmt_bits = [(fmt >> i) & 1 for i in range(14, -1, -1)]

    # Sol üst çevresi
    coords_a = [
        (8, 0), (8, 1), (8, 2), (8, 3), (8, 4), (8, 5), (8, 7), (8, 8),
        (7, 8), (5, 8), (4, 8), (3, 8), (2, 8), (1, 8), (0, 8),
    ]
    for idx, (r, c) in enumerate(coords_a):
        grid[r][c] = fmt_bits[idx]

    # Sağ üst ve sol alt çevresi
    for idx in range(7):
        grid[size - 1 - idx][8] = fmt_bits[idx]
    for idx in range(7, 15):
        grid[8][size - 15 + idx] = fmt_bits[idx]

    return [[int(cell or 0) for cell in row] for row in grid]


def generate_qr_svg(text: str, module_px: int = 6, quiet_zone: int = 2) -> str:
    """Metinden doğrudan gömülebilir QR Kod SVG stringi döndürür."""
    matrix = generate_qr_matrix(text)
    size = len(matrix)
    total = (size + quiet_zone * 2) * module_px
    rects = []
    for r, row in enumerate(matrix):
        for c, val in enumerate(row):
            if val:
                x = (c + quiet_zone) * module_px
                y = (r + quiet_zone) * module_px
                rects.append(
                    f'<rect x="{x}" y="{y}" width="{module_px}" height="{module_px}"/>'
                )
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {total} {total}" '
        f'width="{total}" height="{total}" shape-rendering="crispEdges">'
        f'<rect width="100%" height="100%" fill="#ffffff"/>'
        f'<g fill="#111827">{"".join(rects)}</g></svg>'
    )
