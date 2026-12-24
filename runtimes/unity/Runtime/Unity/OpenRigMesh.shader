Shader "OpenRig/PremultipliedMesh"
{
    Properties
    {
        _MainTex ("Texture (Premultiplied Alpha)", 2D) = "white" {}
        _MultiplyColor ("Multiply Color", Color) = (1, 1, 1, 1)
        _ScreenColor ("Screen Color", Color) = (0, 0, 0, 0)
        _Opacity ("Opacity", Range(0, 1)) = 1
    }
    SubShader
    {
        Tags { "Queue"="Transparent" "RenderType"="Transparent" }
        Cull Off
        ZWrite Off
        Blend One OneMinusSrcAlpha

        Pass
        {
            HLSLPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "UnityCG.cginc"

            struct appdata
            {
                float4 vertex : POSITION;
                float2 uv : TEXCOORD0;
            };

            struct v2f
            {
                float4 pos : SV_POSITION;
                float2 uv : TEXCOORD0;
            };

            sampler2D _MainTex;
            float4 _MultiplyColor;
            float4 _ScreenColor;
            float _Opacity;

            v2f vert(appdata v)
            {
                v2f o;
                o.pos = UnityObjectToClipPos(v.vertex);
                o.uv = v.uv;
                return o;
            }

            fixed4 frag(v2f i) : SV_Target
            {
                float4 c = tex2D(_MainTex, i.uv);
                float3 mulRgb = c.rgb * _MultiplyColor.rgb;
                float3 scrRgb = mulRgb + _ScreenColor.rgb * max(float3(0.0, 0.0, 0.0), float3(c.a, c.a, c.a) - mulRgb);
                float scale = _MultiplyColor.a * _Opacity;
                return float4(scrRgb * scale, c.a * scale);
            }
            ENDHLSL
        }
    }
}
