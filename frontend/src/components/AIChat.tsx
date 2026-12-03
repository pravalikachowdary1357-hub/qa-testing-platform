import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Button, Chip, CircularProgress, Fab, IconButton, Paper, Stack, TextField, Tooltip, Typography } from '@mui/material';
import SmartToyIcon from '@mui/icons-material/SmartToy';
import CloseIcon from '@mui/icons-material/Close';
import SendIcon from '@mui/icons-material/Send';
import { useAuth } from '../context/AuthContext';
import { useProductContext } from '../context/ProductContext';
import { useAiData } from '../ai/useAiData';
import { answer, EXAMPLE_QUESTIONS } from '../ai/assistantEngine';
import { withAI } from '../ai/aiSwitch';

interface Message {
  from: 'me' | 'ai';
  text: string;
  link?: string;
}

// Floating assistant. Answers help questions and live-data questions from
// TestSphere's own data. It never changes anything by itself.
function AIChatBase() {
  const { user } = useAuth();
  const { currentProduct } = useProductContext();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Message[]>([
    { from: 'ai', text: 'Hi! Ask me about defects, tests, coverage or release status. I only read your data and never change it.' },
  ]);
  const { data, loading, reload } = useAiData(currentProduct?.id, open);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, open]);

  const ask = (raw: string) => {
    const question = raw.trim();
    if (!question) return;
    const reply = answer(question, data, {
      productName: currentProduct?.name,
      userName: user?.name,
      userEmail: user?.email,
    });
    setMessages((prev) => [...prev, { from: 'me', text: question }, { from: 'ai', text: reply.text, link: reply.link }]);
    setInput('');
  };

  if (!user) return null;

  return (
    <>
      {!open && (
        <Tooltip title="AI assistant">
          <Fab color="secondary" aria-label="Open AI assistant" onClick={() => setOpen(true)} sx={{ position: 'fixed', right: 24, bottom: 24, zIndex: 1300 }}>
            <SmartToyIcon />
          </Fab>
        </Tooltip>
      )}
      {open && (
        <Paper
          elevation={8}
          sx={{ position: 'fixed', right: 24, bottom: 24, width: { xs: 'calc(100% - 32px)', sm: 380 }, height: 520, maxHeight: '80vh', zIndex: 1300, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
        >
          <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', px: 2, py: 1, bgcolor: 'primary.main', color: 'primary.contrastText' }}>
            <Box>
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>TestSphere assistant</Typography>
              <Typography variant="caption">{currentProduct?.name ?? 'All products'}</Typography>
            </Box>
            <IconButton size="small" color="inherit" aria-label="Close assistant" onClick={() => setOpen(false)}>
              <CloseIcon fontSize="small" />
            </IconButton>
          </Stack>
          <Box sx={{ flexGrow: 1, overflowY: 'auto', p: 1.5 }}>
            {loading && (
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1 }}>
                <CircularProgress size={14} />
                <Typography variant="caption" color="text.secondary">Reading your latest data...</Typography>
              </Stack>
            )}
            {messages.map((m, i) => (
              <Box key={i} sx={{ display: 'flex', justifyContent: m.from === 'me' ? 'flex-end' : 'flex-start', mb: 1 }}>
                <Box sx={{ maxWidth: '85%', px: 1.5, py: 1, borderRadius: 2, bgcolor: m.from === 'me' ? 'primary.main' : 'action.hover', color: m.from === 'me' ? 'primary.contrastText' : 'text.primary' }}>
                  <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{m.text}</Typography>
                  {m.link && (
                    <Button size="small" sx={{ mt: 0.5, p: 0, minWidth: 0 }} onClick={() => { navigate(m.link!); setOpen(false); }}>
                      Open page
                    </Button>
                  )}
                </Box>
              </Box>
            ))}
            <div ref={endRef} />
          </Box>
          <Stack direction="row" spacing={0.5} sx={{ px: 1.5, pb: 0.5, flexWrap: 'wrap', rowGap: 0.5 }}>
            {EXAMPLE_QUESTIONS.slice(0, 4).map((q) => (
              <Chip key={q} size="small" label={q} variant="outlined" onClick={() => ask(q)} />
            ))}
            <Chip size="small" label="refresh data" variant="outlined" onClick={() => void reload()} />
          </Stack>
          <Stack direction="row" spacing={1} sx={{ p: 1.5 }}>
            <TextField
              size="small"
              fullWidth
              placeholder="Ask about your tests..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') ask(input);
              }}
            />
            <IconButton color="primary" aria-label="Send question" onClick={() => ask(input)}>
              <SendIcon />
            </IconButton>
          </Stack>
        </Paper>
      )}
    </>
  );
}

export const AIChat = withAI(AIChatBase);
