import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router";
import { session } from "./api.ts";
import { FakeGateway } from "./pages/FakeGateway.tsx";
import { InvoiceList } from "./pages/InvoiceList.tsx";
import { InvoicePage } from "./pages/InvoicePage.tsx";
import { Login } from "./pages/Login.tsx";
import { NewInvoice } from "./pages/NewInvoice.tsx";
import { PublicPage } from "./pages/PublicPage.tsx";
import { Settings } from "./pages/Settings.tsx";
import "./index.css";
import "./styles.css";

const SellerOnly = () => (session.get() ? <Outlet /> : <Navigate to="/login" replace />);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/i/:token" element={<PublicPage />} />
        <Route path="/gateway/:orderId" element={<FakeGateway />} />
        <Route element={<SellerOnly />}>
          <Route path="/invoices" element={<InvoiceList />} />
          <Route path="/invoices/new" element={<NewInvoice />} />
          <Route path="/invoices/:id" element={<InvoicePage />} />
          <Route path="/settings" element={<Settings />} />
        </Route>
        <Route path="*" element={<Navigate to="/invoices" replace />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
