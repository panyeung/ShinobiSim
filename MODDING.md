# Modding platform
Start with validated data-driven content; progress to declarative rules, visual editors and total conversions. No arbitrary JavaScript execution in imported mods.

## Package contract
Manifest: id, version, compatibleEngineRange, dependencies, conflicts, content paths and hashes. Namespaced IDs; deterministic dependency order; explicit override rules; reject cycles and unresolved references. Campaign pins content manifest. Removing active definitions requires migration or rejection. Assets and text sanitized; bounded archive size and rule execution.

## Content and rules
Bloodlines, techniques, characters, geography, institutions, equipment, events, resources, careers and supernatural entities use validated schemas. Rule DSL supports whitelisted predicates and effects, bounded evaluation, deterministic arithmetic and explicit permissions. Event trigger → conditions → choices → effects; NPC evaluates choices using same AI. No network, filesystem or unrestricted eval. Example: spiritual breakthrough + bloodline present + not awakened → choose awaken (consume energy, set trait, record event) or defer. Validate cost and eligibility at execution.

## Editors
Reuse developer inspectors for character, bloodline, technique, event, institution and world editors. Preview, validate, test in isolated sandbox, export package. Total conversion replaces content and supported rules, not necessarily all engine mechanics. Community sharing optional later. Test dependency conflicts, malicious inputs, deterministic loading, missing mods and save compatibility.
