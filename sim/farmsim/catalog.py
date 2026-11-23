"""Loads packages/catalog/*.json and derives energy content (E) from the recipe graph."""
import json
from dataclasses import dataclass, field
from pathlib import Path

CATALOG_DIR = Path(__file__).resolve().parents[2] / "packages" / "catalog"

# Rare drop E = E_action / chance (ECONOMY §5). E_action is the reference gather energy.
RARE_ACTION_E = 5.0


@dataclass
class Item:
    key: str
    cls: str
    stack: int
    tradable: bool
    npc_band: bool = False
    profession: str | None = None
    E: float = 0.0
    gather: dict | None = None
    tool: dict | None = None
    food: dict | None = None
    decor: dict | None = None
    kit: dict | None = None


@dataclass
class Recipe:
    key: str
    inputs: list[tuple[str, int]]
    energy: float
    out: str
    out_qty: int
    station: str
    profession: str | None
    source: str
    source_value: object
    scroll: bool


@dataclass
class Catalog:
    items: dict[str, Item]
    recipes: dict[str, Recipe]
    drops: dict
    projects: dict
    events: list[dict]
    unlocks: dict
    recipe_for: dict[str, Recipe] = field(default_factory=dict)
    quests: dict = field(default_factory=dict)
    npcs: list = field(default_factory=list)
    teaches: dict = field(default_factory=dict)

    def raw_items(self, profession: str) -> list[Item]:
        return [i for i in self.items.values() if i.cls == "T0" and i.profession == profession]

    def tools_for(self, profession: str) -> list[Item]:
        return [i for i in self.items.values() if i.tool and i.tool["profession"] == profession]


def _read(name: str, directory: Path):
    return json.loads((directory / name).read_text())


def load(directory: Path = CATALOG_DIR) -> Catalog:
    items = {}
    for d in _read("items.json", directory):
        items[d["key"]] = Item(
            key=d["key"], cls=d["class"], stack=d.get("stack", 0), tradable=d.get("tradable", False),
            npc_band=d.get("npcBand", False), profession=d.get("profession"), E=float(d.get("E", 0)),
            gather=d.get("gather"), tool=d.get("tool"), food=d.get("food"), decor=d.get("decor"), kit=d.get("kit"),
        )
    recipes = {}
    for d in _read("recipes.json", directory):
        recipes[d["key"]] = Recipe(
            key=d["key"], inputs=[(k, q) for k, q in d["inputs"]], energy=float(d["energy"]),
            out=d["output"][0], out_qty=d["output"][1], station=d["station"], profession=d["profession"],
            source=d["source"]["type"], source_value=d["source"]["value"], scroll=d["scroll"],
        )
    cat = Catalog(items, recipes, _read("drops.json", directory), _read("projects.json", directory),
                  _read("events.json", directory), _read("unlocks.json", directory))
    cat.quests = _read("quests.json", directory)
    cat.npcs = _read("npcs.json", directory)
    cat.teaches = {d["key"]: d["teaches"] for d in _read("items.json", directory) if d.get("teaches")}
    cat.recipe_for = {r.out: r for r in recipes.values()}
    _derive_energy(cat)
    validate(cat)
    return cat


def _derive_energy(cat: Catalog) -> None:
    drops = cat.drops["perCollect"]
    for table in drops.values():
        for key, chance in table:
            cat.items[key].E = RARE_ACTION_E / chance
    cat.items["recipe_scroll"].E = RARE_ACTION_E / cat.drops["recipeScrollPerCollect"]
    for it in cat.items.values():
        if it.cls == "SCROLL":
            it.E = cat.items["recipe_scroll"].E

    visiting: set[str] = set()

    def energy(key: str) -> float:
        item = cat.items[key]
        if item.E or key not in cat.recipe_for:
            return item.E
        if key in visiting:
            raise ValueError(f"recipe cycle through {key}")
        visiting.add(key)
        r = cat.recipe_for[key]
        item.E = (sum(energy(k) * q for k, q in r.inputs) + r.energy) / r.out_qty
        visiting.discard(key)
        return item.E

    for key in cat.items:
        energy(key)
    # Golden Pumpkin is grown from a Golden Seed over 24h, not crafted.
    cat.items["golden_pumpkin"].E = cat.items["golden_seed"].E + 2 * RARE_ACTION_E


STACK_BY_CLASS = {"T0": 99, "T1": 50, "COMPONENT": 50, "FOOD": 20, "DECOR": 10, "TOOL": 5, "T3": 10, "SCROLL": 10, "KIT": 20, "TICKET": 0}


def validate(cat: Catalog) -> None:
    for r in cat.recipes.values():
        for k, _ in r.inputs:
            if k not in cat.items:
                raise ValueError(f"{r.key}: unknown input {k}")
        if r.out not in cat.items:
            raise ValueError(f"{r.key}: unknown output {r.out}")
    for item in cat.items.values():
        expected = 5 if item.tool else STACK_BY_CLASS.get(item.cls)
        if item.cls != "MARKS" and item.stack != expected:
            raise ValueError(f"{item.key}: stack {item.stack} != {expected} for {item.cls}")
        if item.cls != "MARKS" and item.E <= 0:
            raise ValueError(f"{item.key}: no energy content")
        if item.food and item.food["restoreBps"] >= 10000:
            raise ValueError(f"{item.key}: food restores >= its energy (perpetual motion)")
