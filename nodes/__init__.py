from nodes.loaders import NODE_CLASS_MAPPINGS as _loader_mappings
from nodes.registry import NodeRegistry

NODE_CLASS_MAPPINGS: dict[str, type] = {}
NODE_CLASS_MAPPINGS.update(_loader_mappings)

registry = NodeRegistry()
for _name, _cls in NODE_CLASS_MAPPINGS.items():
    registry.register(_cls)
