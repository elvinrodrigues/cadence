import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="empty-state" style={{ margin: '60px auto', maxWidth: 420 }}>
      <h3 className="empty-title">Page not found</h3>
      <p className="empty-desc">The page you requested does not exist.</p>
      <Link href="/" className="btn-primary">
        Back to Today
      </Link>
    </div>
  );
}
