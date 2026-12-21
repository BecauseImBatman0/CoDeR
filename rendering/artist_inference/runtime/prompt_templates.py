"""Native Ref2VA prompt template for white-model rendering and optional first-frame guidance."""
BASE_PREFIX = 'integrated_multimodal_description: [Shot 1] '


def ref_prompt(base, first):
    if not base.startswith(BASE_PREFIX):
        raise ValueError('Only reviewed H3 base visual prompts can be wrapped')
    body = base[len(BASE_PREFIX):].strip()
    if not body:
        raise ValueError('Empty artist body')
    picture_definition = ('<Picture 1> is the first image of the target video, used as an appearance reference for shared scene elements. ' if first else '')
    picture_retention = ('<Picture 1>: partially_preserved - Use the established materials, colors and lighting of shared visible objects as an appearance guide. Follow <Video 1> for the scene geometry and temporal relationships. ' if first else '')
    return (
        'subject_definitions: ' + picture_definition + '<Video 1> is the white-model source video. <Subject 1> is its existing scene and visible objects.\n\n'
        'summary: [video editing] The target video is a re-rendered version of <Video 1>. Replace the white-model appearance with the materials, colors, lighting and visual style specified below.\n\n'
        'retention_analysis: ' + picture_retention + '<Video 1>: partially_preserved - Preserve the scene layout, object shapes, spatial relationships, occlusions and temporal relationships; replace the white-model surface appearance. <Subject 1>: partially_preserved - Retain the existing objects and geometry while applying the specified material design.\n\n'
        'detailed_description: [Shot 1] ' + body
    )
