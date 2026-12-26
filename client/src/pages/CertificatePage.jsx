import React, { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../providers/AuthProvider';
import { usePageTitle } from '../hooks/usePageTitle';
import { getCourseRewards } from '../lib/rewardsService';

const WIDTH = 1600;
const HEIGHT = 1130;
const NAVY = '#385791';
const INK = '#14223f';
const BLUE = '#59b3e1';
const LOGO_URL = '/images/imported/logo-ngoaingu3k-color-transparent.png';

function loadImage(src) {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

async function drawCertificate(canvas, certificate) {
  const [logo] = await Promise.all([
    loadImage(LOGO_URL),
    ...[400, 600, 800].map((weight) =>
      document.fonts?.load(`${weight} 40px "Be Vietnam Pro"`, 'Chứng chỉ ễ ạ ữ').catch(() => null)
    )
  ]);
  const context = canvas.getContext('2d');
  if (!context) return;
  const center = WIDTH / 2;

  const write = (value, y, size, weight, color, maxWidth = 1240) => {
    context.fillStyle = color;
    let fontSize = size;
    do {
      context.font = `${weight} ${fontSize}px "Be Vietnam Pro", sans-serif`;
      fontSize -= 2;
    } while (context.measureText(value).width > maxWidth && fontSize > 20);
    context.fillText(value, center, y);
  };

  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, WIDTH, HEIGHT);
  context.strokeStyle = NAVY;
  context.lineWidth = 20;
  context.strokeRect(40, 40, WIDTH - 80, HEIGHT - 80);
  context.strokeStyle = BLUE;
  context.lineWidth = 3;
  context.strokeRect(68, 68, WIDTH - 136, HEIGHT - 136);

  if (logo) {
    const scale = Math.min(380 / logo.width, 150 / logo.height);
    context.drawImage(logo, center - (logo.width * scale) / 2, 110, logo.width * scale, logo.height * scale);
  }

  context.textAlign = 'center';
  write('CHỨNG CHỈ HOÀN THÀNH', 370, 68, 800, NAVY);
  write('Trao cho học viên', 450, 30, 400, INK);
  write(certificate.studentName, 560, 84, 800, INK);
  context.fillStyle = BLUE;
  context.fillRect(center - 260, 598, 520, 4);
  write('Đã hoàn thành khóa học', 670, 30, 400, INK);
  write(certificate.courseTitle, 750, 54, 800, NAVY);
  write(`với chuỗi ${certificate.streakDays} ngày học liên tục`, 815, 30, 400, INK);

  context.font = '600 26px "Be Vietnam Pro", sans-serif';
  context.fillStyle = INK;
  context.textAlign = 'left';
  context.fillText(`Ngày cấp: ${new Date(certificate.issuedAt).toLocaleDateString('vi-VN')}`, 130, 1000);
  context.textAlign = 'right';
  context.fillText(`Mã chứng chỉ: ${certificate.code}`, WIDTH - 130, 1000);
}

export default function CertificatePage() {
  usePageTitle('Chứng chỉ hoàn thành');
  const { courseId } = useParams();
  const auth = useAuth();
  const token = auth.session?.access_token;
  const canvasRef = useRef(null);
  const [state, setState] = useState({ loading: true, certificate: null });

  useEffect(() => {
    let active = true;
    getCourseRewards(courseId, token).then((rewards) => {
      if (active) setState({ loading: false, certificate: rewards?.certificate || null });
    });
    return () => {
      active = false;
    };
  }, [courseId, token]);

  const { certificate } = state;

  useEffect(() => {
    if (certificate && canvasRef.current) void drawCertificate(canvasRef.current, certificate);
  }, [certificate]);

  function handleDownload() {
    canvasRef.current?.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `chung-chi-${certificate.code}.png`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'image/png');
  }

  if (state.loading) {
    return <div className="page centered"><p role="status">Đang mở chứng chỉ...</p></div>;
  }

  if (!certificate) {
    return (
      <div className="page centered">
        <p>Bạn chưa có chứng chỉ của khóa này. Hãy hoàn thành đủ bài và chuỗi ngày học.</p>
        <Link className="button" to={`/learn/${courseId}`}>Vào học tiếp</Link>
      </div>
    );
  }

  return (
    <div className="page certificate-page">
      <div className="certificate-page__head">
        <div>
          <h1>Chứng chỉ của bạn</h1>
          <p>
            {certificate.refundStatus === 'refunded'
              ? 'Học phí của khóa này đã được hoàn.'
              : 'Trung tâm đã nhận thông tin và sẽ liên hệ với bạn để hoàn học phí.'}
          </p>
        </div>
        <button type="button" className="button" onClick={handleDownload}>Tải chứng chỉ</button>
      </div>
      <canvas
        ref={canvasRef}
        width={WIDTH}
        height={HEIGHT}
        role="img"
        aria-label={`Chứng chỉ ${certificate.code}: ${certificate.studentName} hoàn thành khóa ${certificate.courseTitle}`}
      />
    </div>
  );
}
