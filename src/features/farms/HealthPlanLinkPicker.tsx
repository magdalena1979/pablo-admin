import type { CsvHealthLink } from "@/features/livestock/csv-confirmation"
import { healthActionTypes, type HealthPlanItem } from "./health-plan.service"
import "./health-plan-link-picker.css"

export function HealthPlanLinkPicker({ items, selected, onChange, linked = [], showAllAnimals = true }: {
  items: HealthPlanItem[]
  selected: CsvHealthLink[]
  onChange(links: CsvHealthLink[]): void
  linked?: readonly string[]
  showAllAnimals?: boolean
}) {
  return <div className="health-plan-link-choices">
    {items.map(item => {
      const saved = linked.includes(item.id)
      const choice = selected.find(link => link.itemId === item.id)
      return <div key={item.id} className="health-plan-link-choice">
        <label>
          <input type="checkbox" checked={saved || Boolean(choice)} disabled={saved} onChange={event => {
            onChange(event.target.checked ? [...selected, { itemId: item.id, allAnimals: false }]
              : selected.filter(link => link.itemId !== item.id))
          }}/>
          <span><strong>{item.name}</strong><small>{[item.animal_group, healthActionTypes[item.action_type], saved ? "Vinculado" : ""].filter(Boolean).join(" · ")}</small></span>
        </label>
        {showAllAnimals && choice && !saved && <label className="health-plan-link-scope">
          <input type="checkbox" checked={choice.allAnimals} onChange={event =>
            onChange(selected.map(link => link.itemId === item.id ? { ...link, allAnimals: event.target.checked } : link))}/>
          Se hizo a todos los animales reconocidos en esta jornada
        </label>}
      </div>
    })}
  </div>
}
