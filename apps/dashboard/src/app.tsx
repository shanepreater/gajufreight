import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router';
import { useCompanies } from './api/client.ts';
import { ComingSoon, Preview } from './coming-soon/frame.tsx';
import { COMING_SOON } from './coming-soon/parts.tsx';
import { MyShipments } from './screens/my-shipments.tsx';
import { NotFound } from './screens/not-found.tsx';
import { RequestQuotes } from './screens/request-quotes.tsx';
import { ShipmentPage } from './screens/shipment-page.tsx';
import { Sign } from './screens/sign.tsx';
import { StepPage } from './screens/step-page.tsx';
import { CastProvider } from './ui/company.tsx';
import { LanguageProvider } from './ui/language.tsx';
import { CompanyMenu, Shell } from './ui/shell.tsx';

export function App() {
  const [queries] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1 } } }));
  return (
    <QueryClientProvider client={queries}>
      <LanguageProvider>
        <BrowserRouter><Screens /></BrowserRouter>
      </LanguageProvider>
    </QueryClientProvider>
  );
}

function Screens() {
  const { isSuccess } = useCompanies();
  // Until the companies load, only the language can be changed.
  if (!isSuccess) return <Shell><CastProvider>{null}</CastProvider></Shell>;
  return (
    <CastProvider>
      <Shell company={<CompanyMenu />}>
        <Routes>
          <Route path="/" element={<MyShipments />} />
          <Route path="/request-quotes" element={<RequestQuotes />} />
          <Route path="/shipments/:id" element={<ShipmentPage />} />
          <Route path="/shipments/:id/quote" element={<StepPage key="quote" step="quote" />} />
          <Route path="/shipments/:id/book" element={<StepPage key="book" step="book" />} />
          <Route path="/shipments/:id/confirm" element={<StepPage key="confirm" step="confirm" />} />
          <Route path="/shipments/:id/scan-in" element={<StepPage key="scanIn" step="scanIn" />} />
          <Route path="/shipments/:id/deliver" element={<StepPage key="deliver" step="deliver" />} />
          <Route path="/sign" element={<Sign />} />
          <Route path={COMING_SOON} element={<ComingSoon />} />
          <Route path={`${COMING_SOON}/:screen/:part?`} element={<Preview />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Shell>
    </CastProvider>
  );
}
