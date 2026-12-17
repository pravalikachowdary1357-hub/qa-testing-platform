import { Box, Divider, Drawer, List, ListItemButton, ListItemIcon, ListItemText, Toolbar, Typography } from '@mui/material';
import LogoutIcon from '@mui/icons-material/Logout';
import SmartToyIcon from '@mui/icons-material/SmartToy';
import { isAIOn, setAIOn } from '../../ai/aiSwitch';
import { useNavigate } from 'react-router-dom';
import { NavItem } from './NavItem';
import { navItems } from '../../routes/routeConfig';
import { useAuth } from '../../context/AuthContext';
import testSphereLogo from '../../assets/testsphere-logo.png';
import { MODULE_THEMES, SIDEBAR, SIDEBAR_GROUPS, moduleKeyFromPath } from '../../theme/moduleThemes';

export const DRAWER_WIDTH = 260;

interface SidebarProps {
  mobileOpen: boolean;
  onClose: () => void;
}

function SectionLabel({ children }: { children: string }) {
  return (
    <Typography
      variant="caption"
      sx={{
        display: 'block',
        px: 2,
        pt: 2,
        pb: 0.75,
        color: SIDEBAR.muted,
        fontWeight: 700,
        letterSpacing: '0.08em',
        textTransform: 'uppercase',
        fontSize: '0.68rem',
      }}
    >
      {children}
    </Typography>
  );
}

export function Sidebar({ mobileOpen, onClose }: SidebarProps) {
  const { user, hasPermission, logout } = useAuth();
  const navigate = useNavigate();
  // Logout is available to every role, pinned to the bottom of the sidebar.
  const handleLogout = async () => {
    onClose();
    await logout();
    navigate('/login', { replace: true });
  };
  // "Top Management" is a dashboard-only role: it sees the Dashboard and
  // nothing else in the menu (not even the Settings/Profile entry).
  const dashboardOnly = user?.roleName === 'Top Management';
  const visibleNavItems = navItems.filter((item) =>
    dashboardOnly ? item.path === '/' : !item.permission || hasPermission(item.permission),
  );
  const groupOf = (path: string) => MODULE_THEMES[moduleKeyFromPath(path)]?.group ?? 'main';

  const drawerContent = (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', background: SIDEBAR.background }}>
      <Toolbar
        sx={{
          flexDirection: 'column',
          alignItems: 'flex-start',
          justifyContent: 'center',
          gap: 0.25,
          py: 1,
          flexShrink: 0,
          bgcolor: '#fff',
          borderBottom: '1px solid',
          borderColor: 'divider',
        }}
      >
        <Box component="img" src={testSphereLogo} alt="TestSphere" sx={{ height: 32, width: 'auto' }} />
        {user?.roleName && (
          <Typography variant="caption" noWrap sx={{ pl: 0.25, fontSize: '0.8rem', fontWeight: 600, color: 'secondary.main' }}>
            {user.roleName}
          </Typography>
        )}
      </Toolbar>
      <Box sx={{ overflowY: 'auto', flexGrow: 1, pb: 2 }}>
        {SIDEBAR_GROUPS.map((group) => {
          const items = visibleNavItems.filter((item) => groupOf(item.path) === group.key);
          if (items.length === 0) return null;
          return (
            <Box key={group.key}>
              <SectionLabel>{group.key === 'main' ? `${user?.roleName ?? 'My'} tools` : group.label}</SectionLabel>
              <List disablePadding sx={{ px: 1 }}>
                {items.map((item) => (
                  <NavItem key={item.path} item={item} onNavigate={onClose} />
                ))}
              </List>
            </Box>
          );
        })}
      </Box>
      <Divider sx={{ borderColor: 'rgba(255,255,255,0.14)' }} />
      <List disablePadding sx={{ px: 1, py: 1, flexShrink: 0 }}>
        <ListItemButton
          data-testid="ai-toggle"
          onClick={() => setAIOn(!isAIOn())}
          aria-label="Turn AI assistance on or off"
          sx={{
            borderRadius: 1.5,
            py: 0.75,
            color: '#fff',
            // Green = AI is ON, red = AI is OFF, so the state is clear at a glance.
            bgcolor: isAIOn() ? '#2e7d32' : '#c62828',
            '& .MuiListItemIcon-root': { color: '#fff' },
            '&:hover': { bgcolor: isAIOn() ? '#1b5e20' : '#b71c1c' },
          }}
        >
          <ListItemIcon sx={{ minWidth: 34 }}>
            <SmartToyIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText primary={`AI assistance ${isAIOn() ? 'ON' : 'OFF'}`} slotProps={{ primary: { variant: 'body2', sx: { fontWeight: 600 } } }} />
        </ListItemButton>
        <ListItemButton
          onClick={handleLogout}
          aria-label="Log out"
          sx={{
            borderRadius: 1.5,
            py: 0.75,
            color: SIDEBAR.text,
            '& .MuiListItemIcon-root': { color: SIDEBAR.text },
            '&:hover': { bgcolor: SIDEBAR.hover },
          }}
        >
          <ListItemIcon sx={{ minWidth: 34 }}>
            <LogoutIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText primary="Logout" slotProps={{ primary: { variant: 'body2', sx: { fontWeight: 600 } } }} />
        </ListItemButton>
      </List>
    </Box>
  );

  return (
    <Box component="nav" sx={{ width: { sm: DRAWER_WIDTH }, flexShrink: { sm: 0 } }}>
      {/* Temporary drawer: overlays content, used on small screens */}
      <Drawer
        variant="temporary"
        open={mobileOpen}
        onClose={onClose}
        ModalProps={{ keepMounted: true }}
        sx={{
          display: { xs: 'block', sm: 'none' },
          '& .MuiDrawer-paper': { boxSizing: 'border-box', width: DRAWER_WIDTH, border: 'none' },
        }}
      >
        {drawerContent}
      </Drawer>
      {/* Permanent drawer: always visible, used on sm screens and up */}
      <Drawer
        variant="permanent"
        open
        sx={{
          display: { xs: 'none', sm: 'block' },
          '& .MuiDrawer-paper': { boxSizing: 'border-box', width: DRAWER_WIDTH, border: 'none' },
        }}
      >
        {drawerContent}
      </Drawer>
    </Box>
  );
}
