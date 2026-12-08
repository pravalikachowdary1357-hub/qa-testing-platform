import type { ReactElement } from 'react';
import type SvgIcon from '@mui/material/SvgIcon';

export interface NavItemConfig {
  path: string;
  label: string;
  icon: typeof SvgIcon;
  element: ReactElement;
  // The ":read" permission required to see and open this module. Omitted
  // for Dashboard, which every role can see (it's an unguarded aggregate
  // view, not backed by its own permissioned controller).
  permission?: string;
  // Workflow 2 modules (Test Targets, Execution Center, ...). Hidden and
  // not routable unless VITE_WORKFLOW2_ENABLED=true, so Workflow 1 is
  // unchanged until the new workflow is approved.
  workflow2?: boolean;
}
