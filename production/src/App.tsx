import { BrowserRouter, Route, Routes } from "react-router"

import { Layout } from "@/components/layout"
import { Analysis } from "@/pages/analysis"
import { EmaScan } from "@/pages/emascan"
import { Gfs15 } from "@/pages/gfs15"
import { Overview } from "@/pages/overview"
import { Picks } from "@/pages/picks"
import { RsiBoard } from "@/pages/rsi-board"
import { RsiDiv } from "@/pages/rsidiv"
import { Scanner } from "@/pages/scanner"

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Overview />} />
          <Route path="picks" element={<Picks />} />
          <Route path="scanner" element={<Scanner />} />
          <Route path="emascan" element={<EmaScan />} />
          <Route path="gfs15" element={<Gfs15 />} />
          <Route path="rsidiv" element={<RsiDiv />} />
          <Route path="rsi" element={<RsiBoard />} />
          <Route path="analysis" element={<Analysis />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
