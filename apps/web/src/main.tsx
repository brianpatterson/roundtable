import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createSnackbars } from './design-system';
import { recordUncaughtErrors } from './shared/diagnostics';
import { App } from './shell/App';
import { Providers, createQueryClient } from './shell/Providers';

recordUncaughtErrors();

const snackbars = createSnackbars();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Providers snackbars={snackbars} queryClient={createQueryClient(snackbars)}>
      <App />
    </Providers>
  </StrictMode>,
);
