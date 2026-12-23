طرنيب ليبيا — نظام الحسابات (2026-12-23)

1) الملفات
ارفع الثلاثة مع بعض: server.js و index.html و accounts.js
https://github.com/mahmodliby204/tarneeb-libya/upload  ثم Commit changes
قبل ما تكمل الخطوات الجاية اللعبة تشتغل مثل قبل، و«حسابي» يكتب إن الحسابات مش مفعلة.

كل المتغيرات تنضاف في Render: خدمة tarneeb-libya > Environment > Add Environment Variable.
لا ترسل قيمهم لأي شخص، ولا تحطهم في GitHub ولا في المحادثة.

2) قاعدة البيانات (ضرورية، وبيها يشتغل الحفظ واللعب كضيف)
- افتح حساب في neon.com وأنشئ Project في منطقة قريبة من منطقة خدمة Render.
- انسخ Connection string كاملة (تبدا بـ postgresql://).
- في Render: DATABASE_URL = الرابط
- الجداول تنعمل لوحدها. في Logs لازم تشوف: الحسابات شغالة
- لو تختار Render Postgres المدفوعة: استعمل Internal Database URL. المجانية من Render تنتهي بعد 30 يوم، ما تستعملهاش للحسابات.

3) البريد (للتسجيل بالبريد واستعادة كلمة المرور)
- افتح حساب في brevo.com، أضف Sender وأكده، وبعدها أنشئ API key (مش SMTP key).
- في Render: BREVO_API_KEY = المفتاح ، MAIL_FROM = البريد اللي أكدته
- لو Brevo رفض الاتصال من Render، راجع إعداد Authorized IPs في حسابك.
- عنوان Gmail ممكن يخلي الرسائل تمشي للبريد المزعج. قبل النشر الرسمي اشتري دومين وأكده في Brevo.

4) فيسبوك
- في developers.facebook.com أنشئ App واختار Facebook Login.
- Valid OAuth Redirect URI:
  https://tarneeb-libya-99el.onrender.com/auth/facebook/callback
- Privacy Policy URL:  https://tarneeb-libya-99el.onrender.com/privacy
- Data Deletion Callback URL:  https://tarneeb-libya-99el.onrender.com/auth/facebook/delete
- في Render: FACEBOOK_APP_ID و FACEBOOK_APP_SECRET
- جرب بحسابك أول. باش يدخل أي شخص لازم تنشر التطبيق في Meta وتزيد صلاحية public_profile، وممكن يطلبوا توثيق.

5) اختياري
- CONTACT_EMAIL = بريد يظهر في صفحة الخصوصية (مطلوب عملياً قبل Google Play)
- BASE_URL = لو ركبت دومين خاص

كيف يشتغل
- الضيف عنده حساب في الخادم من أول مرة. لما يسجل، نفس الحساب يولي دائم. ولو دخل على حساب موجود، تقدم الضيف ينضاف ليه.
- المستوى والنقاط والرتبة يحسبهم الخادم من نتيجة المباراة، والجهاز ما يقدرش يبعتهم.
- المباراة الجارية تنحفظ نسخة منها كل ثانيتين تقريباً، وترجع بعد إعادة تشغيل الخادم.
- لو قاعدة البيانات انقطعت، النتائج تستنى في ذاكرة الخادم وتنحفظ لما ترجع. لو الخادم نفسه انطفى فجأة في نفس الوقت، النتائج المستنية تضيع.
- الضيف اللي يمسح بيانات المتصفح يفقد حسابه، لازم يسجل باش يكون مضمون.
- تقدم النسخة القديمة يدخل مرة واحدة وبحد أقصى (3000 خبرة، 500 مباراة)، ونقاط الرتبة القديمة ما تنتقلش لأنها كانت في الجهاز.
- اللي يطلع من مباراة مربوعة قبل نهايتها تنحسب عليه النتيجة اللي كملها الكمبيوتر بداله.
