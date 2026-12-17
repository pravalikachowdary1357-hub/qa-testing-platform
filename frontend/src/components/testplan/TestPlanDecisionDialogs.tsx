import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { ApiTestPlan, TestPlanReviewDecision } from '../../types/testPlan';
import type { ESignatureStatus, SignatureInput } from '../../types/eSignature';
import { fetchESignatureStatus } from '../../api/eSignatures';
import { EMPTY_SIGNATURE, SignatureFields, toSignaturePayload } from './SignatureFields';

const DECISIONS: { value: TestPlanReviewDecision; label: string }[] = [
  { value: 'APPROVED', label: 'Approve' },
  { value: 'RETURNED_FOR_REWORK', label: 'Return for rework' },
  { value: 'REJECTED', label: 'Reject' },
];

interface ReviewProps {
  plan: ApiTestPlan | null;
  onClose: () => void;
  onSubmit: (
    decision: TestPlanReviewDecision,
    comment: string,
    signature?: SignatureInput,
  ) => Promise<void>;
}

// Approve / return / reject something that is waiting for the Test Manager.
export function ReviewDecisionDialog({
  open,
  title,
  itemName,
  details,
  signing,
  onClose,
  onSubmit,
}: {
  open: boolean;
  title: string;
  itemName: string;
  details?: ReactNode;
  // When given and enabled, approving needs an electronic signature.
  signing?: ESignatureStatus | null;
  onClose: () => void;
  onSubmit: (
    decision: TestPlanReviewDecision,
    comment: string,
    signature?: SignatureInput,
  ) => Promise<void>;
}) {
  const [decision, setDecision] = useState<TestPlanReviewDecision>('APPROVED');
  const [comment, setComment] = useState('');
  const [signature, setSignature] = useState<SignatureInput>(EMPTY_SIGNATURE);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setDecision('APPROVED');
      setComment('');
      setSignature(EMPTY_SIGNATURE);
      setError(null);
      setBusy(false);
    }
    // Clear the password from memory when the dialog closes.
    if (!open) setSignature(EMPTY_SIGNATURE);
  }, [open]);

  const needsComment = decision !== 'APPROVED';
  const needsSignature = decision === 'APPROVED' && Boolean(signing?.enabled);
  const submit = async () => {
    if (needsComment && !comment.trim()) {
      setError('Explain why in a comment.');
      return;
    }
    if (needsSignature) {
      if (!signature.password) {
        setError('Enter your password to sign.');
        return;
      }
      if (signing?.codeRequired && !signature.code?.trim()) {
        setError('Enter the code from your authenticator app.');
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(
        decision,
        comment.trim(),
        needsSignature ? toSignaturePayload(signature) : undefined,
      );
      onClose();
    } catch (err: unknown) {
      // Keep the meaning and reason, but make the person retype the password and code.
      setSignature((s) => ({ ...s, password: '', code: '' }));
      setError(err instanceof Error ? err.message : 'Failed to save the decision.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <Typography variant="body1" sx={{ fontWeight: 600 }}>
            {itemName}
          </Typography>
          {details}
          <RadioGroup
            row
            value={decision}
            onChange={(e) => setDecision(e.target.value as TestPlanReviewDecision)}
          >
            {DECISIONS.map((d) => (
              <FormControlLabel key={d.value} value={d.value} control={<Radio />} label={d.label} />
            ))}
          </RadioGroup>
          <TextField
            label={needsComment ? 'Comment (required)' : 'Comment (optional)'}
            fullWidth
            multiline
            minRows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          {needsSignature && signing && (
            <SignatureFields status={signing} value={signature} onChange={setSignature} />
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant="contained" onClick={submit} disabled={busy}>
          {needsSignature ? 'Sign and approve' : 'Save decision'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function TestPlanReviewDialog({ plan, onClose, onSubmit }: ReviewProps) {
  const [signing, setSigning] = useState<ESignatureStatus | null>(null);
  useEffect(() => {
    if (!plan) return;
    let cancelled = false;
    fetchESignatureStatus().then((status) => {
      if (!cancelled) setSigning(status);
    });
    return () => {
      cancelled = true;
    };
  }, [plan]);

  return (
    <ReviewDecisionDialog
      open={Boolean(plan)}
      title="Review test plan"
      itemName={plan?.name ?? ''}
      signing={signing}
      details={
        <Box>
          <Typography variant="subtitle2" color="text.secondary">
            Exit (completion) criteria
          </Typography>
          {plan?.exitCriteria ? (
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
              {plan.exitCriteria}
            </Typography>
          ) : (
            <Alert severity="warning" sx={{ mt: 0.5 }}>
              No exit criteria defined — the plan cannot be approved until they are added.
            </Alert>
          )}
        </Box>
      }
      onClose={onClose}
      onSubmit={onSubmit}
    />
  );
}

export function TestPlanCompleteDialog({
  plan,
  onClose,
  onSubmit,
}: {
  plan: ApiTestPlan | null;
  onClose: () => void;
  onSubmit: (summary: string) => Promise<void>;
}) {
  const [summary, setSummary] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (plan) {
      setSummary('');
      setError(null);
      setBusy(false);
    }
  }, [plan]);

  const submit = async () => {
    if (!summary.trim()) {
      setError('Describe how the completion criteria were met.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(summary.trim());
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to sign off.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={Boolean(plan)} onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Sign off test completion</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <Typography variant="body1" sx={{ fontWeight: 600 }}>
            {plan?.name}
          </Typography>
          <Box>
            <Typography variant="subtitle2" color="text.secondary">
              Exit (completion) criteria
            </Typography>
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
              {plan?.exitCriteria || '—'}
            </Typography>
          </Box>
          <TextField
            label="Completion summary (required)"
            helperText="How the exit criteria were met, residual risks, open items"
            fullWidth
            multiline
            minRows={3}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
          />
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button variant="contained" onClick={submit} disabled={busy}>
          Sign off completion
        </Button>
      </DialogActions>
    </Dialog>
  );
}
