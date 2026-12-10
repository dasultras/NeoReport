import { RouterProvider } from "@tanstack/react-router";
import { StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "@/components/ui/toast";
import { router } from "@/router";
import "./index.css";

createRoot(document.querySelector("#root")!).render(
  <StrictMode>
    <Toaster>
      <Suspense>
        <RouterProvider router={router} />
      </Suspense>
    </Toaster>
  </StrictMode>,
);
