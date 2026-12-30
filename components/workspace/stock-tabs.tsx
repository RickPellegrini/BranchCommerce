import Link from "next/link"
import { Boxes, RefreshCw } from "lucide-react"
import { routes } from "@/lib/tenant/navigation"
import "./stock-tabs.css"

export function StockTabs({ active }: { active: "stock" | "sync" }) {
  return (
    <nav aria-label="Seções do estoque" className="inventory-tabs">
      <Link href={routes.stock} aria-current={active === "stock" ? "page" : undefined}>
        <Boxes size={16} aria-hidden />
        Produtos
      </Link>
      <Link href={routes.automation} aria-current={active === "sync" ? "page" : undefined}>
        <RefreshCw size={16} aria-hidden />
        Sincronização
      </Link>
    </nav>
  )
}
