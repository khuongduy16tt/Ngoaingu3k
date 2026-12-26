// Thời lượng video Google Drive.
//
// Khung phát của Drive không cho trang web đọc thời lượng hay vị trí đang phát,
// nên máy chủ tự đọc phần đầu mục (moov/mvhd) của file mp4. Chỉ tải vài chục KB
// chứ không tải cả video.

const HEAD_BYTES = 64 * 1024;
const MAX_JUMPS = 8;
const FETCH_TIMEOUT_MS = 8000;

export function getDriveFileId(url) {
  const value = String(url || '');
  const match = value.match(/\/d\/([A-Za-z0-9_-]{20,})/) || value.match(/[?&]id=([A-Za-z0-9_-]{20,})/);
  return match ? match[1] : '';
}

/** Đọc số giây từ một đoạn byte có chứa box mvhd; 0 khi không có. */
export function readMvhdSeconds(buffer) {
  const at = buffer.indexOf('mvhd', 0, 'latin1');
  if (at < 0) return 0;

  const isLong = buffer[at + 4] === 1;
  const scaleAt = at + (isLong ? 24 : 16);
  if (buffer.length < scaleAt + 12) return 0;

  const timescale = buffer.readUInt32BE(scaleAt);
  const duration = isLong ? Number(buffer.readBigUInt64BE(scaleAt + 4)) : buffer.readUInt32BE(scaleAt + 4);
  const seconds = timescale ? duration / timescale : 0;
  // Video bài giảng không thể dài quá 12 tiếng: số lớn hơn là đọc nhầm.
  return Number.isFinite(seconds) && seconds > 0 && seconds < 43200 ? Math.round(seconds) : 0;
}

/**
 * Lần theo các box cấp ngoài cùng của file mp4 tới box moov.
 * `readRange(start, length)` trả về Buffer (rỗng khi hết file).
 */
export async function findMp4Duration(readRange) {
  let offset = 0;

  for (let jump = 0; jump < MAX_JUMPS; jump += 1) {
    const chunk = await readRange(offset, HEAD_BYTES);
    let cursor = 0;

    while (cursor + 16 <= chunk.length) {
      const type = chunk.toString('latin1', cursor + 4, cursor + 8);
      if (!/^[A-Za-z0-9 ]{4}$/.test(type)) return 0;
      let size = chunk.readUInt32BE(cursor);
      if (size === 1) size = Number(chunk.readBigUInt64BE(cursor + 8));

      if (type === 'moov') return readMvhdSeconds(chunk.subarray(cursor)) ||
        readMvhdSeconds(await readRange(offset + cursor, HEAD_BYTES));
      if (size < 8) return 0;
      cursor += size;
    }

    if (cursor === 0) return 0;
    offset += cursor;
  }

  return 0;
}

/** Số giây của video; 0 khi không đọc được (file khóa, không phải mp4...). */
export async function fetchDriveVideoSeconds(fileId) {
  const url = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;

  try {
    return await findMp4Duration(async (start, length) => {
      const response = await fetch(url, {
        headers: { Range: `bytes=${start}-${start + length - 1}` },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
      });
      // Không nhận 200: đó là cả file (hoặc trang báo lỗi) chứ không phải một đoạn.
      if (response.status !== 206) {
        await response.body?.cancel();
        return Buffer.alloc(0);
      }
      return Buffer.from(await response.arrayBuffer());
    });
  } catch (error) {
    console.warn('[fetchDriveVideoSeconds]', error.message);
    return 0;
  }
}
