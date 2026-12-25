import { useEffect, useState } from 'react';
import { fetchBillingCyclePdf } from '../../services/creditCardApi';
import { formatDate } from '../../utils/formatters';

/** Shows the statement PDF of a billing cycle in a dialog, with a download link. Styles: CreditCardDetailView.css */
const BillingCyclePdfViewer = ({ paymentMethodId, cycle, onClose }) => {
  const [pdfUrl, setPdfUrl] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let closed = false;
    let objectUrl = null;
    fetchBillingCyclePdf(paymentMethodId, cycle.id)
      .then((blob) => {
        if (closed) return;
        objectUrl = URL.createObjectURL(blob);
        setPdfUrl(objectUrl);
      })
      .catch((err) => {
        if (!closed) setError(err.message);
      });
    return () => {
      closed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [paymentMethodId, cycle.id]);

  return (
    <div className="cc-pdf-viewer-overlay" onClick={onClose}>
      <div className="cc-pdf-viewer-modal" onClick={(e) => e.stopPropagation()}>
        <div className="cc-pdf-viewer-header">
          <h3>Statement PDF</h3>
          <span className="cc-pdf-viewer-period">
            {formatDate(cycle.cycle_start_date)} - {formatDate(cycle.cycle_end_date)}
          </span>
          <button
            className="cc-pdf-viewer-close"
            onClick={onClose}
            aria-label="Close statement PDF"
          >
            ✕
          </button>
        </div>
        <div className="cc-pdf-viewer-content">
          {error && (
            <p className="cc-pdf-viewer-message" role="alert">
              Could not load the statement: {error}
            </p>
          )}
          {!error && !pdfUrl && (
            <p className="cc-pdf-viewer-message" role="status">
              Loading statement…
            </p>
          )}
          {pdfUrl && <iframe src={pdfUrl} title="Statement PDF" className="cc-pdf-iframe" />}
        </div>
        <div className="cc-pdf-viewer-actions">
          {pdfUrl && (
            <a
              href={pdfUrl}
              download={`statement-${cycle.cycle_end_date}.pdf`}
              className="cc-pdf-download-btn"
            >
              📥 Download
            </a>
          )}
          <button className="cc-pdf-close-btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

export default BillingCyclePdfViewer;
