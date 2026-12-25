# Modding platform
Start with validated data-driven content; progress to declarative rules, visual editors and total conversions. No arbitrary JavaScript execution in imported mods.

## Package contract
Manifest: id, version, compatibleEngineRange, dependencies, conflicts, content paths and hashes. Namespaced IDs; deterministic dependency order; explicit override rules; reject cycles and unresolved references. Campaign pins content manifest. Removing active definitions requires migration or rejection. Assets and text sanitized; bounded archive size and rule execution.

## Content and rules
Bloodlines, techniques, characters, geography, institutions, equipment, events, resources, careers and supernatural entities use validated schemas. Rule DSL supports whitelisted predicates and effects, bounded evaluation, deterministic arithmetic and explicit permissions. Event trigger → conditions → choices → effects; NPC evaluates choices using same AI. No network, filesystem or unrestricted eval. Example: spiritual breakthrough + bloodline present + not awakened → choose awaken (consume energy, set trait, record event) or defer. Validate cost and eligibility at execution.

## Editors
Reuse developer inspectors for character, bloodline, technique, event, institution and world editors. Preview, validate, test in isolated sandbox, export package. Total conversion replaces content and supported rules, not necessarily all engine mechanics. Community sharing optional later. Test dependency conflicts, malicious inputs, deterministic loading, missing mods and save compatibility.

## 已定设计

具体格式、上限、可改字段、规则语言、管理器和编辑器步骤见 [M9 设计](docs/M9_DESIGN.md) §5–§9，验收见 [M9 测试计划](docs/M9_TEST_PLAN.md)。尚未实现。

对上文的收窄，以 M9 为准：

- 包是单个 JSON 文件，不含图片或其他素材，因此没有「content paths」和压缩包。
- 可以改已有内容的数值和文字，可以增加规则、特征和剧本；不能增删省份、家族、技法等基础条目。
- 世界创建后模组集合不变；不支持在存档中移除或升级模组。
