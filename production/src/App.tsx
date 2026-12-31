import { BrowserRouter, Navigate, Route, Routes } from "react-router";

import { AuthGate } from "@/components/auth-gate";
import { Layout } from "@/components/layout";
import { Analysis } from "@/pages/analysis";
import { Guide } from "@/pages/guide";
import { Overview } from "@/pages/overview";
import { Srsi } from "@/pages/srsi";
import { Rsi60 } from "@/pages/rsi60";
import { IndexEma } from "@/pages/index-ema";
import { LevelsPage } from "@/pages/levels";
import { WorldPage } from "@/pages/world";
import { OptionPlan } from "@/pages/option-plan";
import { Lab } from "@/pages/lab";
import { News } from "@/pages/news";
import { Me } from "@/pages/me";
import { Picks } from "@/pages/picks";
import { Scanner } from "@/pages/scanner";
import { PAPER_BOOKS } from "@/lib/features"
import { Cleanup } from "@/pages/cleanup"
import { Agent } from "@/pages/agent"

export default function App() {
  return (
    <BrowserRouter>
      <AuthGate>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Overview />} />
            <Route path="picks" element={PAPER_BOOKS ? <Picks /> : <Navigate to="/" replace />} />
            <Route path="scanner" element={<Scanner />} />
            {/* the EMA Cross page was removed (21 Dec 2026): old links go to the overview */}
            <Route path="emascan" element={<Navigate to="/" replace />} />
            <Route path="analysis" element={<Analysis />} />
            <Route path="guide" element={<Guide />} />
            <Route path="srsi" element={<Srsi />} />
            <Route path="rsi60" element={<Rsi60 />} />
            <Route path="index-ema" element={<IndexEma />} />
            <Route path="levels" element={<LevelsPage />} />
            <Route path="world" element={<WorldPage />} />
            <Route path="option-plan" element={<OptionPlan />} />
            <Route path="lab" element={PAPER_BOOKS ? <Lab /> : <Navigate to="/" replace />} />
            <Route path="cleanup" element={<Cleanup />} />
            <Route path="agent" element={<Agent />} />
            <Route path="news" element={<News />} />
            <Route path="me" element={<Me />} />
            {/* the RSI board was removed (5 Dec 2026): old links go to the overview */}
            <Route path="rsi" element={<Navigate to="/" replace />} />
            {/* the Divergence page was removed (18 Dec 2026): old links go to the overview */}
            <Route path="rsidiv" element={<Navigate to="/" replace />} />
            {/* the MTF Pullback page was removed (18 Dec 2026) */}
            <Route path="gfs15" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </AuthGate>
    </BrowserRouter>
  );
}
