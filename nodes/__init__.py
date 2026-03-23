from nodes.loaders import NODE_CLASS_MAPPINGS as _loader_mappings
from nodes.processing import NODE_CLASS_MAPPINGS as _processing_mappings
from nodes.segmentation import NODE_CLASS_MAPPINGS as _segmentation_mappings
from nodes.measurement import NODE_CLASS_MAPPINGS as _measurement_mappings
from nodes.registry import NodeRegistry

NODE_CLASS_MAPPINGS: dict[str, type] = {}
NODE_CLASS_MAPPINGS.update(_loader_mappings)
NODE_CLASS_MAPPINGS.update(_processing_mappings)
NODE_CLASS_MAPPINGS.update(_segmentation_mappings)
NODE_CLASS_MAPPINGS.update(_measurement_mappings)

registry = NodeRegistry()
for _name, _cls in NODE_CLASS_MAPPINGS.items():
    registry.register(_cls)
