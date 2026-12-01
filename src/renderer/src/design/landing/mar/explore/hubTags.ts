export interface HubCatalogTags {
  openSource: boolean
  models: string[]
  tags: string[]
}

export const HUB_TAGS: Record<string, HubCatalogTags> = {
  image_qwen_image_2_1_image_edit: {
    openSource: true,
    models: ['Qwen Image 2.1'],
    tags: ['Image Edit', 'Int8']
  },
  image_z_image_turbo: {
    openSource: true,
    models: ['Z-Image-Turbo'],
    tags: ['Image', 'Text to Image']
  },
  image_krea2_turbo_t2i: { openSource: true, models: ['Krea 2'], tags: ['Text to Image'] },
  image_moss_image_t2i: { openSource: true, models: ['MOSS-Image'], tags: ['Text to Image'] },
  api_nano_banana_2_1_t2i: {
    openSource: false,
    models: ['Nano Banana'],
    tags: ['Text to Image', 'API', 'Image']
  },
  image_qwen_image_edit_2509: {
    openSource: true,
    models: ['Qwen-Image'],
    tags: ['ControlNet', 'Image Edit']
  },
  api_bytedance_seedream_5_0_pro_image_edit: {
    openSource: false,
    models: ['Seedream 5.0 Pro'],
    tags: ['API', 'Image Edit']
  },
  api_bytedance_seedream_5_0_pro_t2i: {
    openSource: false,
    models: ['Seedream 5.0 Pro'],
    tags: ['API', 'Text to Image']
  },
  image_qwen_image_2_1_turbo_image_edit: {
    openSource: true,
    models: ['Qwen Image 2.1'],
    tags: ['Image Edit']
  },
  api_nano_banana_pro: {
    openSource: false,
    models: ['Gemini3 Pro Image Preview', 'Google', 'Nano Banana Pro'],
    tags: ['API', 'Image', 'Image Edit']
  },
  image_qwen_image_2_1_t2i: {
    openSource: true,
    models: ['Qwen Image 2.1'],
    tags: ['Text to Image', 'Int8']
  },
  image_p_h3_image_edit: {
    openSource: true,
    models: ['P-H3-Image', 'MiniMax H3'],
    tags: ['Image Edit', 'Int8']
  },
  api_openai_gpt_image_25_sunburst_image_edit: {
    openSource: false,
    models: ['GPT Image 2.5'],
    tags: ['API', 'Image Edit']
  },
  image_moss_image_edit: { openSource: true, models: ['MOSS-Image'], tags: ['Image Edit'] },
  api_grok_image_edit: { openSource: false, models: ['Grok'], tags: ['API', 'Image Edit'] },
  api_nano_banana_2_1_image_edit: {
    openSource: false,
    models: ['Nano Banana'],
    tags: ['Image Edit', 'Image', 'API']
  },
  api_google_nano_banana2_image_edit: {
    openSource: false,
    models: ['Google', 'Nano Banana 2'],
    tags: ['API', 'Image Edit']
  },
  image_flux2: {
    openSource: true,
    models: ['FLUX', 'FLUX.2 Dev'],
    tags: ['Image', 'Image Edit', 'Text to Image']
  },
  image_qwen_image_edit_2511: {
    openSource: true,
    models: ['Qwen-Image-Edit'],
    tags: ['Image Edit']
  },
  utility_seedvr2_image_upscale: { openSource: true, models: ['SeedVR2'], tags: ['Image Upscale'] },
  'template_qwen_multiangle.app': {
    openSource: true,
    models: ['Qwen-Image-Edit'],
    tags: ['Image Edit']
  },
  utility_seedvr2_7b_int8_upscale_image: {
    openSource: true,
    models: ['SeedVR2'],
    tags: ['Image Upscale', 'Int8']
  },
  'utility_z_image_turbo_2k_upscaler.app': {
    openSource: true,
    models: ['Z-Image-Turbo'],
    tags: ['Image Upscale']
  },
  api_magnific_image_upscale_creative: {
    openSource: false,
    models: ['Magnific'],
    tags: ['API', 'Image Upscale']
  },
  image_qwen_image_2_1_background_removal: {
    openSource: true,
    models: ['Qwen Image 2.1'],
    tags: ['Remove Background', 'Int8']
  },
  templates_hellorob_facegen_skindetail_upscale: {
    openSource: true,
    models: ['Z-Image-Turbo'],
    tags: ['Image Upscale', 'Portrait']
  },
  api_clarity_ai_crystal_upscale: {
    openSource: false,
    models: ['Crystal Upscaler'],
    tags: ['Image Upscale']
  },
  video_minimax_h3_i2v: {
    openSource: true,
    models: ['MiniMax H3'],
    tags: ['Image to Video', 'Int8', 'Video']
  },
  video_ltx2_3_i2v: {
    openSource: true,
    models: ['LTX-2.3', 'Lightricks'],
    tags: ['Image to Video', 'Video']
  },
  video_wan2_2_14B_i2v: {
    openSource: true,
    models: ['Wan', 'Wan2.2'],
    tags: ['Image to Video', 'Video']
  },
  video_minimax_h3_r2v: {
    openSource: true,
    models: ['MiniMax H3'],
    tags: ['Reference to Video', 'Int8', 'Video']
  },
  video_ltx2_5_i2v: {
    openSource: true,
    models: ['LTX-2.5'],
    tags: ['Image to Video', 'Int8', 'Video']
  },
  video_minimax_h3_t2v: {
    openSource: true,
    models: ['MiniMax H3'],
    tags: ['Text to Video', 'Int8', 'Video']
  },
  api_seedance2_5_r2v: {
    openSource: false,
    models: ['Seedance 2.5'],
    tags: ['API', 'Reference to Video']
  },
  video_pika_h3_flex_ref2va: {
    openSource: true,
    models: ['MiniMax H3'],
    tags: ['Reference to Video', 'LoRA', 'Video']
  },
  video_fastvideo_fasth3_i2v: {
    openSource: true,
    models: ['MiniMax H3'],
    tags: ['Image to Video', 'Int8']
  },
  video_fasth3_ominiref_r2v: {
    openSource: true,
    models: ['MiniMax H3'],
    tags: ['Reference to Video', 'Video']
  },
  video_wan_animate2: {
    openSource: true,
    models: ['Wan Animate'],
    tags: ['Motion Control', 'Int8']
  },
  api_seedance2_5_i2v_1080p: {
    openSource: false,
    models: ['Seedance 2.5'],
    tags: ['API', 'Image to Video']
  },
  video_ltx2_5_t2v: {
    openSource: true,
    models: ['LTX-2.5'],
    tags: ['Video', 'Text to Video', 'Int8']
  },
  video_ltx2_3_ia2v: {
    openSource: true,
    models: ['LTX-2.3'],
    tags: ['Image to Video', 'Lip Sync', 'Video']
  },
  video_pika_h3_flex_t2v: {
    openSource: true,
    models: ['MiniMax H3'],
    tags: ['Text to Video', 'Video']
  },
  video_ltx2_5_flf2v: { openSource: true, models: ['LTX-2.5'], tags: ['FLF2V', 'Int8', 'Video'] },
  utility_nvidia_rtx_video_enhance: {
    openSource: true,
    models: ['NVIDIA RTX Video'],
    tags: ['Video Upscale']
  },
  utility_seedvr2_3b_int8_upscale_video: {
    openSource: true,
    models: ['SeedVR2'],
    tags: ['Video Upscale', 'Int8']
  },
  utility_seedvr2_video_upscale: { openSource: true, models: ['SeedVR2'], tags: ['Video Upscale'] },
  utility_depth_anything3_video_depth_estimation: {
    openSource: true,
    models: ['Depth Anything v3'],
    tags: ['ControlNet']
  },
  utility_video_upscale: { openSource: true, models: ['Wan', 'Wan2.2'], tags: ['Video Upscale'] },
  api_topaz_starlight_precise25: {
    openSource: false,
    models: ['Topaz'],
    tags: ['Video Upscale', 'API']
  },
  api_minimax_h3_max_recast: {
    openSource: false,
    models: ['MiniMax H3'],
    tags: ['API', 'Video', 'Video Edit']
  },
  utility_void_video_inpainting: {
    openSource: true,
    models: ['VOID'],
    tags: ['Video Edit', 'Inpainting']
  },
  api_elevenlabs_v4_text_to_speech: {
    openSource: false,
    models: ['ElevenLabs'],
    tags: ['Text to Speech', 'Audio', 'API']
  },
  audio_minimax_music_3: {
    openSource: true,
    models: ['MiniMax Music 3'],
    tags: ['Audio', 'Text to Music']
  },
  api_fishaudio_voice_clone_tts: {
    openSource: false,
    models: ['Fish Audio'],
    tags: ['API', 'TTS', 'Voice Cloning']
  },
  api_mirelo_video_to_sfx: {
    openSource: false,
    models: ['Mirelo'],
    tags: ['Video', 'Audio', 'API']
  },
  audio_ace_step1_5_xl_turbo: {
    openSource: true,
    models: ['ACE-Step'],
    tags: ['Music', 'Text to Music']
  },
  api_fishaudio_drama3_directed: {
    openSource: false,
    models: ['Fish Audio'],
    tags: ['API', 'TTS']
  },
  api_elevenlabs_text_to_sound_effects: {
    openSource: false,
    models: ['ElevenLabs'],
    tags: ['Audio', 'Text to Audio', 'API']
  },
  api_mirelo_text_to_sfx: {
    openSource: false,
    models: ['Mirelo'],
    tags: ['Text to Audio', 'Audio', 'API']
  },
  '3d_pixal3d_trellis2_image_to_model': {
    openSource: true,
    models: ['Pixal3D', 'TRELLIS.2'],
    tags: ['3D', 'Image to 3D', 'Int8']
  },
  '3d_pixal3d_multi_views': {
    openSource: true,
    models: ['Pixal3D'],
    tags: ['3D', 'Image to 3D', 'Int8']
  },
  '3d_triposplat_image_to_gaussian_splat': {
    openSource: true,
    models: ['TripoSplat'],
    tags: ['3D', 'Image to 3D']
  },
  '3d_hunyuan3d-v2.1': {
    openSource: true,
    models: ['Hunyuan3D', 'Tencent'],
    tags: ['Image to 3D', '3D']
  },
  utility_sam3d_body: { openSource: true, models: ['SAM 3D Body'], tags: ['3D'] },
  '3d_idol_image_to_gaussian_splat': {
    openSource: true,
    models: ['Idol', 'TripoSplat'],
    tags: ['3D', 'Image to 3D']
  },
  api_tripo_p2_multiview_to_model: { openSource: false, models: ['Tripo P2'], tags: ['3D', 'API'] },
  api_tripo_p2_image_to_model: {
    openSource: false,
    models: ['Tripo P2'],
    tags: ['3D', 'API', 'Image to 3D']
  },
  'templates-9grid_social_media-v2.0': {
    openSource: false,
    models: ['Nano Banana Pro'],
    tags: ['API', 'Image Edit']
  },
  templates_rob_kling3_0_multishot_llm_product: {
    openSource: false,
    models: ['Kling 3.0'],
    tags: ['API', 'Image to Video']
  },
  'templates-assemble_dieline': {
    openSource: false,
    models: ['Google', 'Google Gemini Image', 'Nano Banana Pro'],
    tags: ['API', 'Image Edit']
  },
  'templates-car_product': {
    openSource: false,
    models: ['Kling', 'Seedream'],
    tags: ['API', 'FLF2V', 'Image to Video']
  },
  'templates-subject_product_swap.app': {
    openSource: false,
    models: ['Gemini3 Pro Image Preview', 'Google', 'Nano Banana Pro'],
    tags: ['API', 'Image Edit']
  },
  template_image_speech_to_video: {
    openSource: false,
    models: ['ElevenLabs', 'LTX-2.3'],
    tags: ['API', 'Lip Sync']
  },
  template_product_placement: {
    openSource: false,
    models: ['Gemini-3.1-Pro', 'Kling 3.0', 'Nano Banana 2'],
    tags: ['API', 'Image Edit', 'Video']
  },
  'templates-wan2_1_infinitetalk_music': {
    openSource: true,
    models: ['Wan2.1 InfiniteTalk'],
    tags: ['Audio to Video', 'Lip Sync', 'Video']
  },
  template_purz_wan22_animate_auto_character_replace: {
    openSource: true,
    models: ['Wan Animate'],
    tags: ['Character Replacement', 'Video Edit']
  },
  'templates-1_click_multiple_character_angles-v1.0': {
    openSource: true,
    models: ['Qwen-Image-Edit'],
    tags: ['Image Edit']
  },
  'templates-character_sheet': {
    openSource: false,
    models: ['Gemini3 Pro Image Preview', 'Google', 'Nano Banana Pro'],
    tags: ['API', 'Character Reference']
  },
  template_ltx2_3_ic_lora_ingredients: {
    openSource: true,
    models: ['LTX-2.3'],
    tags: ['Reference to Video']
  },
  'templates-multiple_consistent_shots-nb_pro': {
    openSource: false,
    models: ['Nano Banana Pro'],
    tags: ['API', 'Image Edit']
  },
  'templates-1_click_multiple_scene_angles-v1.0': {
    openSource: true,
    models: ['Qwen-Image-Edit'],
    tags: ['Image Edit']
  },
  'templates-fashion_shoot_vton': {
    openSource: false,
    models: ['Nano Banana Pro'],
    tags: ['API', 'Image Edit']
  },
  'templates_text_prompt_to_360hdr.app': {
    openSource: true,
    models: ['Qwen-Image'],
    tags: ['Text to Image']
  },
  templates_graphic_design_recomposer: {
    openSource: false,
    models: ['Nano Banana 2', 'Nano Banana Pro'],
    tags: ['API', 'Brand Design']
  },
  'templates-3x3_grid_brand_icons': {
    openSource: false,
    models: ['Nano Banana Pro'],
    tags: ['API', 'Brand Design']
  },
  'templates-3D_logo_texture_animation': {
    openSource: false,
    models: ['ByteDance', 'Seedream', 'Google Gemini', 'Nano Banana Pro'],
    tags: ['API', 'Brand Design', 'FLF2V']
  },
  template_purz_nb2_single_image_sprite_sheet: {
    openSource: false,
    models: ['Nano Banana 2'],
    tags: ['API', 'Image Edit']
  },
  'templates-poster_to_2x2_mockups-v2.0': {
    openSource: false,
    models: ['Nano Banana Pro'],
    tags: ['API', 'Brand Design']
  }
}
