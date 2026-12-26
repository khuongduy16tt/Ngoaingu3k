import React, { useEffect, useState } from 'react';
import { PaginationControls, usePagination } from '../../components/Pagination';
import { getCertificates, updateRefundStatus } from '../../lib/rewardsService';
import { toFriendlyError } from '../../lib/friendlyError';

const STATUS_LABELS = { pending: 'Chờ liên hệ', contacted: 'Đã liên hệ', refunded: 'Đã hoàn học phí' };

export function AdminRefundPanel({ token }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(true);
  const [error, setError] = useState('');
  const [savingId, setSavingId] = useState('');
  const pagination = usePagination(rows, { pageSize: 10, resetKey: rows.length });

  async function reload() {
    setLoading(true);
    setError('');
    try {
      const data = await getCertificates(token);
      setReady(Boolean(data));
      setRows(data || []);
    } catch (loadError) {
      setError(toFriendlyError(loadError, 'Chưa tải được danh sách hoàn học phí.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleStatus(row, refundStatus) {
    setSavingId(row.id);
    setError('');
    try {
      await updateRefundStatus(row.id, refundStatus, token);
      setRows((previous) => previous.map((item) => (item.id === row.id ? { ...item, refundStatus } : item)));
    } catch (saveError) {
      setError(toFriendlyError(saveError, 'Chưa lưu được trạng thái.'));
    } finally {
      setSavingId('');
    }
  }

  return (
    <section className="content-card content-card--enterprise admin-panel">
      <div className="section-head">
        <div>
          <span className="eyebrow">Học viên hoàn thành khóa</span>
          <h2>Hoàn học phí</h2>
        </div>
        <button type="button" className="button-ghost" onClick={() => void reload()} disabled={loading}>
          Làm mới
        </button>
      </div>
      {error ? <p className="auth-message auth-message--error" role="alert">{error}</p> : null}
      {loading ? (
        <p className="empty-state">Đang tải danh sách...</p>
      ) : !ready ? (
        <p className="empty-state">
          Phần cúp và chứng chỉ chưa bật. Chạy file supabase/study-rewards-migration.sql trong Supabase rồi tải lại.
        </p>
      ) : (
        <>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Học viên</th>
                  <th>Liên hệ</th>
                  <th>Khóa học</th>
                  <th>Chuỗi</th>
                  <th>Chứng chỉ</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {rows.length ? (
                  pagination.pageItems.map((row) => (
                    <tr key={row.id}>
                      <td data-label="Học viên">{row.studentName}</td>
                      <td data-label="Liên hệ">
                        {row.phone || 'Chưa có số điện thoại'}
                        <br />
                        <small>{row.email}</small>
                      </td>
                      <td data-label="Khóa học">{row.courseTitle}</td>
                      <td data-label="Chuỗi">{row.streakDays} ngày</td>
                      <td data-label="Chứng chỉ">
                        {row.code}
                        <br />
                        <small>{new Date(row.issuedAt).toLocaleDateString('vi-VN')}</small>
                      </td>
                      <td data-label="Trạng thái">
                        <select
                          aria-label={`Trạng thái hoàn học phí của ${row.studentName}`}
                          value={row.refundStatus}
                          disabled={savingId === row.id}
                          onChange={(event) => void handleStatus(row, event.target.value)}
                        >
                          {Object.entries(STATUS_LABELS).map(([value, label]) => (
                            <option key={value} value={value}>{label}</option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={6}>Chưa có học viên nào đủ điều kiện hoàn học phí.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <PaginationControls {...pagination} label="học viên" />
        </>
      )}
    </section>
  );
}
