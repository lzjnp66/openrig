shader_type canvas_item;
render_mode blend_premul_alpha;

uniform vec4 multiply_color : source_color = vec4(1.0, 1.0, 1.0, 1.0);
uniform vec4 screen_color : source_color = vec4(0.0, 0.0, 0.0, 0.0);
uniform float opacity : hint_range(0.0, 1.0) = 1.0;

void fragment() {
	vec4 c = texture(TEXTURE, UV);
	vec3 mul_rgb = c.rgb * multiply_color.rgb;
	vec3 scr_rgb = mul_rgb + screen_color.rgb * max(vec3(0.0), vec3(c.a) - mul_rgb);
	float scale = multiply_color.a * opacity;
	COLOR = vec4(scr_rgb * scale, c.a * scale);
}
