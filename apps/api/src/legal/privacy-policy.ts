import { LOCATION_HISTORY_RETENTION_DAYS } from '@jack/contracts';

/**
 * The privacy policy, as a string in the bundle rather than a file on disk.
 *
 * Both app stores refuse a submission without a reachable policy URL, which
 * makes this page part of the deployment rather than a document beside it. A
 * `.html` asset would need the Dockerfile to copy non-TypeScript files out of
 * `src` and into `dist`, and the day that copy step is forgotten the page 404s
 * in production while every local run serves it happily. A `.ts` file cannot be
 * left behind by a build that compiles TypeScript.
 *
 * Everything claimed below is checkable against this repository. A policy that
 * overstates what is collected is a lie that costs trust; one that understates
 * it is a lie that costs a rejection.
 *
 * Where a claim is a number the code also knows, the number is interpolated
 * rather than typed. The retention window is the whole reason: a policy that
 * promises seven days while the sweep keeps thirty is not a stale document, it
 * is a false statement to every customer who read it.
 */

/**
 * Shown to the reader and sent as `Last-Modified`.
 *
 * Bump this by hand when the text changes. Deriving it from the file mtime would
 * make it the date of the last deployment instead - every redeploy would claim
 * the policy had been rewritten.
 */
export const PRIVACY_POLICY_UPDATED_AT = '2026-11-04';

const CONTACT_EMAIL = 'privacy@jackmarket.sa';

/**
 * Self-contained: one file, no external stylesheet, no script, no font
 * download. helmet's default CSP allows inline `<style>` but blocks inline
 * `<script>`, and a privacy policy that fetches a third-party asset in order to
 * render is making a request it is in the middle of promising not to make.
 */
export const PRIVACY_POLICY_HTML = `<!doctype html>
<html lang="ar" dir="rtl">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>سياسة الخصوصية - جاك</title>
    <style>
      :root {
        color-scheme: light dark;
        --ink: #1a1a1f;
        --muted: #5b5b66;
        --rule: #e2e2e8;
        --accent: #6b2fb3;
        --surface: #ffffff;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --ink: #ececf1;
          --muted: #a0a0ad;
          --rule: #32323c;
          --accent: #b98cf0;
          --surface: #16161b;
        }
      }
      * {
        box-sizing: border-box;
      }
      body {
        margin: 0;
        padding: 2rem 1.25rem 5rem;
        background: var(--surface);
        color: var(--ink);
        font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif;
        font-size: 1rem;
        line-height: 1.9;
      }
      main {
        max-width: 46rem;
        margin: 0 auto;
      }
      h1 {
        font-size: 1.75rem;
        line-height: 1.4;
        margin: 0 0 0.25rem;
      }
      h2 {
        font-size: 1.2rem;
        margin: 2.5rem 0 0.75rem;
        padding-top: 1.25rem;
        border-top: 1px solid var(--rule);
      }
      h3 {
        font-size: 1.02rem;
        margin: 1.75rem 0 0.5rem;
        color: var(--accent);
      }
      p,
      li {
        color: var(--ink);
      }
      ul {
        padding-inline-start: 1.25rem;
      }
      li {
        margin-bottom: 0.4rem;
      }
      .updated {
        color: var(--muted);
        font-size: 0.9rem;
        margin: 0 0 2rem;
      }
      .lede {
        font-size: 1.05rem;
      }
      table {
        width: 100%;
        border-collapse: collapse;
        margin: 1rem 0;
        font-size: 0.95rem;
      }
      th,
      td {
        text-align: start;
        padding: 0.6rem 0.5rem;
        border-bottom: 1px solid var(--rule);
        vertical-align: top;
      }
      th {
        color: var(--muted);
        font-weight: 600;
      }
      code {
        font-family: ui-monospace, 'Cascadia Code', Consolas, monospace;
        font-size: 0.88em;
        direction: ltr;
        unicode-bidi: embed;
      }
      a {
        color: var(--accent);
      }
      footer {
        margin-top: 3rem;
        padding-top: 1.25rem;
        border-top: 1px solid var(--rule);
        color: var(--muted);
        font-size: 0.9rem;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>سياسة الخصوصية</h1>
      <p class="updated">تطبيقات جاك للتسوق والتوصيل &mdash; آخر تحديث: ${PRIVACY_POLICY_UPDATED_AT}</p>

      <p class="lede">
        هذه السياسة تشرح ما نجمعه، ولماذا، ومع من نشاركه، وكم نحتفظ به. كُتبت لتُقرأ لا
        لتُوقَّع، وكل ما فيها قابل للتحقق من سلوك التطبيق نفسه.
      </p>

      <h2>1. نطاق هذه السياسة</h2>
      <p>تغطي هذه السياسة تطبيقين منفصلين، ولكل منهما جمهور مختلف:</p>
      <ul>
        <li>
          <strong>جاك &mdash; تطبيق العميل:</strong> متاح للجميع، لشراء البقالة وتتبع الطلب.
        </li>
        <li>
          <strong>جاك للسائقين:</strong> تطبيق داخلي لمندوبي التوصيل المتعاقدين معنا فقط. لا
          يُفتح حساب فيه بالتسجيل الذاتي، بل يُنشئه مدير الفرع.
        </li>
      </ul>
      <p>
        ما يُجمع في أحدهما لا يُجمع في الآخر. الفروق موضّحة في كل بند، لأن أهم فرق بينهما
        &mdash; تتبّع الموقع في الخلفية &mdash; موجود في تطبيق السائق فقط.
      </p>

      <h2>2. البيانات التي نجمعها</h2>

      <h3>2.1 في تطبيق العميل</h3>
      <table>
        <tr>
          <th>البيان</th>
          <th>الغرض</th>
        </tr>
        <tr>
          <td>رقم الجوال</td>
          <td>هو هوية الدخول نفسها. نرسل إليه رمزاً مؤقتاً للتحقق، ونستخدمه للتواصل بشأن طلبك.</td>
        </tr>
        <tr>
          <td>الاسم</td>
          <td>لمناداتك به، ولتسليم الطلب للشخص الصحيح.</td>
        </tr>
        <tr>
          <td>البريد الإلكتروني</td>
          <td><strong>اختياري.</strong> لإرسال الفواتير فقط. التطبيق يعمل كاملاً بدونه.</td>
        </tr>
        <tr>
          <td>عناوين التوصيل</td>
          <td>
            المدينة والحي والشارع ورقم المبنى والشقة والرقم الإضافي والرمز البريدي وملاحظات
            الوصول، <strong>مع إحداثيات الموقع</strong>. المندوب يحتاج الإحداثيات ليجد بابك،
            والملاحظات هي ما تكتبه أنت.
          </td>
        </tr>
        <tr>
          <td>اسم وجوال المستلم</td>
          <td>مخزَّنان مع كل عنوان، لأن الطلب قد يُسلَّم لغيرك.</td>
        </tr>
        <tr>
          <td>الموقع الجغرافي</td>
          <td>
            أثناء استخدام التطبيق فقط. انظر البند 3 &mdash; وهو <strong>اختياري بالكامل</strong>.
          </td>
        </tr>
        <tr>
          <td>السلة والطلبات</td>
          <td>الأصناف والكميات والأسعار وحالة الطلب وسجل تغيّر الحالة والكوبونات المستخدمة.</td>
        </tr>
        <tr>
          <td>بيانات الدفع</td>
          <td>
            المبلغ والعملة وحالة العملية ومعرّفها عند مزود الدفع وسبب الفشل إن فشلت. <strong
              >لا نرى رقم بطاقتك ولا نخزّنه ولا يمر بخوادمنا إطلاقاً</strong
            > &mdash; انظر البند 5.
          </td>
        </tr>
        <tr>
          <td>الجلسات والأجهزة</td>
          <td>
            سجل لكل جهاز سجّلت الدخول منه، لنستطيع إنهاء جلسة بعينها ولنكتشف سرقة بيانات الدخول.
          </td>
        </tr>
      </table>

      <h3>2.2 في تطبيق السائق</h3>
      <p>إضافة إلى ما سبق، بوصف المندوب مستخدماً للنظام:</p>
      <ul>
        <li>
          <strong>موقع المندوب أثناء التوصيل</strong>، بما في ذلك والتطبيق في الخلفية أو الشاشة
          مقفلة: الإحداثيات ودقة القراءة والسرعة والاتجاه ووقت أخذها من شريحة الـ GPS. انظر البند
          3.
        </li>
        <li>
          <strong>رمز إشعارات الجهاز</strong> (من خدمة Firebase Cloud Messaging)، لإشعاره بطلب
          جديد. هذا الرمز يعرّف الجهاز لا الشخص، ولا يُستخدم إلا لإرسال الإشعار.
        </li>
        <li>
          <strong>بيانات العمل:</strong> الطلبات المُسندة إليه، أوقات القبول والوصول والتسليم،
          المبالغ النقدية المُحصَّلة وتسوياتها، ومشكلات التوصيل المُبلَّغ عنها. هذه سجلات عمل
          يراها مدير الفرع.
        </li>
      </ul>

      <h3>2.3 ما لا نجمعه</h3>
      <p>بشكل قاطع، ولا في أي من التطبيقين:</p>
      <ul>
        <li><strong>بيانات البطاقات.</strong> لا رقم، ولا تاريخ انتهاء، ولا رمز تحقق.</li>
        <li><strong>جهات الاتصال، الصور، الكاميرا، الميكروفون، التقويم، الملفات.</strong></li>
        <li>
          <strong>المعرّفات الإعلانية</strong> (IDFA / Advertising ID). لا نعرض إعلانات ولا نطلب
          إذن التتبّع.
        </li>
        <li>
          <strong>لا توجد أدوات تحليلات أو تتبّع سلوك من أي طرف ثالث</strong> في أي من التطبيقين
          &mdash; لا Google Analytics، ولا Facebook SDK، ولا بدائلها.
        </li>
        <li><strong>لا نتتبعك عبر تطبيقات أو مواقع أخرى</strong>، ولا نشارك بياناتك لأجل ذلك.</li>
      </ul>

      <h2>3. الموقع الجغرافي &mdash; بالتفصيل</h2>
      <p>هذا أكثر بند يستحق القراءة، والتطبيقان يتعاملان مع الموقع بشكلين مختلفين تماماً.</p>

      <h3>3.1 العميل: أثناء الاستخدام فقط، واختياري</h3>
      <ul>
        <li>
          نطلب الإذن لغرضين: اختيار <strong>أقرب فرع</strong> إليك، و<strong>تعبئة عنوان جديد</strong>
          بدل كتابته يدوياً.
        </li>
        <li>
          القراءة <strong>لحظية وعند الطلب</strong>: تحدث عندما تفتح شاشة تحتاجها، لا بشكل دوري،
          ولا والتطبيق مغلق أو في الخلفية.
        </li>
        <li>
          <strong>الرفض لا يعطّل شيئاً.</strong> اختر الفرع من القائمة واكتب العنوان بنفسك،
          والتطبيق يعمل كما هو.
        </li>
        <li>
          <strong>لا نبني سجلاً لتحركاتك.</strong> ما يُحفظ هو إحداثيات العنوان الذي اخترت حفظه،
          لا أثر تنقّلك.
        </li>
      </ul>

      <h3>3.2 المندوب: أثناء التوصيل فقط، ومرئي</h3>
      <ul>
        <li>
          التتبّع <strong>يبدأ بعد قبول طلب توصيل</strong>، لا عند تسجيل الدخول ولا عند فتح
          التطبيق.
        </li>
        <li>
          <strong>يتوقف تلقائياً</strong> عند تسليم الطلب أو الخروج من الدوام. لا يوجد وضع يتتبع
          فيه التطبيق مندوباً ليس في توصيل.
        </li>
        <li>
          على أندرويد يرافقه <strong>إشعار دائم لا يمكن إخفاؤه</strong>، وعلى iOS
          <strong>مؤشر الموقع في شريط الحالة</strong>. هذا مقصود: المندوب يرى بعينه، في كل لحظة،
          أن موقعه يُقرأ الآن.
        </li>
        <li>
          <strong>الغرض محدود:</strong> إظهار موقع المندوب للعميل الذي ينتظر طلبه، وحساب وقت
          الوصول المتوقع. لا يُستخدم لقياس أداء خارج نطاق الطلب.
        </li>
        <li>
          <strong>الاحتفاظ: ${LOCATION_HISTORY_RETENTION_DAYS} أيام.</strong> سجل مسار التوصيل
          يُحذف آلياً بعد ${LOCATION_HISTORY_RETENTION_DAYS} أيام من أخذ القراءة، بعملية تنظيف
          تعمل كل ساعة. البيانات الباقية بعد ذلك هي أوقات الطلب وحالاته، لا المسار.
        </li>
      </ul>

      <h2>4. لماذا نجمع هذه البيانات</h2>
      <ul>
        <li>
          <strong>لتنفيذ العقد بينك وبيننا:</strong> لا يمكن توصيل طلب دون عنوان، ولا تحصيل ثمنه
          دون عملية دفع، ولا تسجيل دخول دون رقم جوال.
        </li>
        <li>
          <strong>للالتزام النظامي:</strong> الفواتير والسجلات المحاسبية والضريبية مطلوبة بموجب
          الأنظمة المعمول بها في المملكة العربية السعودية.
        </li>
        <li>
          <strong>لأمن الحساب:</strong> كشف محاولات الدخول المتكررة، واكتشاف إعادة استخدام رموز
          الدخول المسروقة.
        </li>
        <li>
          <strong>لإدارة العمل:</strong> في تطبيق السائق، إسناد الطلبات ومطابقة النقد المُحصَّل.
        </li>
      </ul>
      <p>
        <strong>لا نستخدم بياناتك للإعلان، ولا نبيعها، ولا نؤجّرها، ولا نشاركها لأغراض تسويقية
        &mdash; لا لطرف ثالث ولا لشركة تابعة.</strong>
      </p>

      <h2>5. مع من نشارك البيانات</h2>
      <p>مع مزودي خدمة نحتاجهم للتشغيل، وبالحد الأدنى الذي تتطلبه الخدمة:</p>
      <table>
        <tr>
          <th>الجهة</th>
          <th>ما تراه</th>
        </tr>
        <tr>
          <td>مزود بوابة الدفع</td>
          <td>
            بيانات بطاقتك تُدخل عنده مباشرة ولا تمر بنا. وفي التحقق المصرفي (3-D Secure) يُحوّلك
            التطبيق إلى صفحة بنكك في المتصفح. ما يعود إلينا هو نتيجة العملية ومعرّفها، لا رقم
            البطاقة.
          </td>
        </tr>
        <tr>
          <td>خرائط Google</td>
          <td>
            لرسم الخريطة فقط، يطلب الجهاز صور الخريطة من Google. استخدام Google لهذه الطلبات يخضع
            لسياسة الخصوصية الخاصة بها.
          </td>
        </tr>
        <tr>
          <td>Firebase Cloud Messaging</td>
          <td>
            <strong>في تطبيق السائق فقط.</strong> لتوصيل الإشعار إلى الجهاز. محتوى الإشعار معرّف
            الطلب وحالته، لا بيانات العميل.
          </td>
        </tr>
        <tr>
          <td>مزود الرسائل القصيرة</td>
          <td>رقم جوالك ورمز التحقق، لإيصال الرمز إليك.</td>
        </tr>
        <tr>
          <td>مزود الاستضافة السحابية</td>
          <td>
            يستضيف الخوادم وقاعدة البيانات. لا يصل إلى البيانات لأغراضه، والوصول محصور بفريقنا.
          </td>
        </tr>
      </table>
      <p>
        ونشاركها كذلك عند طلب نظامي مُلزم من جهة مختصة في المملكة، وفي هذه الحالة نقدّم القدر
        المطلوب تحديداً لا أكثر.
      </p>

      <h2>6. مدة الاحتفاظ</h2>
      <table>
        <tr>
          <th>البيان</th>
          <th>المدة</th>
        </tr>
        <tr>
          <td>مسار موقع المندوب</td>
          <td><strong>${LOCATION_HISTORY_RETENTION_DAYS} أيام</strong>، ثم يُحذف آلياً</td>
        </tr>
        <tr>
          <td>رموز التحقق (OTP)</td>
          <td>دقائق، وتُستهلك بعد استخدامها</td>
        </tr>
        <tr>
          <td>مفاتيح منع تكرار العمليات</td>
          <td>24 ساعة</td>
        </tr>
        <tr>
          <td>الطلبات والفواتير وسجلات الدفع</td>
          <td>للمدة التي تفرضها الأنظمة المحاسبية والضريبية في المملكة</td>
        </tr>
        <tr>
          <td>العناوين وبيانات الحساب</td>
          <td>حتى تحذفها، أو حتى حذف الحساب</td>
        </tr>
      </table>
      <p>
        حين يُحذف حساب أو عنوان، تبقى الطلبات المرتبطة به ضمن السجل المحاسبي، ومعها العنوان الذي
        سُلّم إليه فعلاً &mdash; فتغييره بأثر رجعي يفسد سجل ما حدث.
      </p>

      <h2>7. كيف نحمي البيانات</h2>
      <ul>
        <li>كل اتصال بين التطبيق والخادم مشفَّر عبر HTTPS.</li>
        <li>قاعدة البيانات مشفَّرة على القرص، وغير مكشوفة للإنترنت &mdash; لا تُستقبَل اتصالاً إلا من خوادمنا.</li>
        <li>كلمات سر الموظفين مخزَّنة كبصمة تشفيرية أحادية الاتجاه، لا كنص.</li>
        <li>
          رموز الدخول قصيرة العمر وتُدوَّر دورياً؛ وإعادة استخدام رمز قديم تُلغي كل جلسات الجهاز
          فوراً &mdash; وهكذا تُكتشف السرقة.
        </li>
        <li>
          سجلات الخادم تحجب بياناتك الحساسة قبل كتابتها: ترويسة الدخول وكلمة السر ورمز التحقق
          تُحذف ولا تُسجَّل.
        </li>
        <li>وصول فريقنا محدود بالدور: موظف الفرع يرى فرعه، والمندوب يرى طلباته.</li>
      </ul>

      <h2>8. حقوقك</h2>
      <p>وفق نظام حماية البيانات الشخصية في المملكة العربية السعودية، لك أن:</p>
      <ul>
        <li><strong>تعرف</strong> ما نجمعه عنك ولماذا &mdash; وهذا ما تقرأه الآن.</li>
        <li><strong>تطلب نسخة</strong> من بياناتك.</li>
        <li><strong>تصحّح</strong> أي بيان غير صحيح. الاسم والعناوين قابلة للتعديل داخل التطبيق.</li>
        <li><strong>تحذف</strong> حسابك بنفسك من داخل التطبيق، دون أن تراسل أحداً (التفصيل أدناه).</li>
        <li><strong>تسحب الإذن</strong> الذي منحته. إذن الموقع يُسحب من إعدادات نظام جهازك في أي وقت، ودون أن يتعطّل التطبيق.</li>
        <li><strong>تشتكي</strong> إلى الجهة المختصة بحماية البيانات في المملكة.</li>
      </ul>
      <p>
        لممارسة أي من ذلك راسلنا على
        <a href="mailto:${CONTACT_EMAIL}"><code>${CONTACT_EMAIL}</code></a> من البريد أو برقم
        الجوال المسجَّل في الحساب. نرد خلال ثلاثين يوماً.
      </p>

      <h3>حذف الحساب</h3>
      <p>
        في تطبيق العميل: <strong>حسابي &rarr; حذف الحساب</strong>. يطلب التطبيق تأكيداً واحداً، ثم
        يُنفَّذ الحذف فوراً &mdash; لا طلب يُراجَع، ولا مهلة انتظار.
      </p>
      <p>ما يُحذف أو يُفرَج عنه في اللحظة نفسها:</p>
      <ul>
        <li>
          <strong>رقم الجوال والبريد الإلكتروني.</strong> يُفرَج عنهما لا أن يُعطَّلا، فيمكن
          لصاحب الرقم نفسه أن يُنشئ حساباً جديداً به غداً.
        </li>
        <li><strong>الاسم</strong> على الحساب.</li>
        <li><strong>كل العناوين المحفوظة.</strong></li>
        <li><strong>كل الجلسات</strong> &mdash; يُسجَّل الخروج من كل الأجهزة في الوقت ذاته.</li>
        <li><strong>كل رموز الإشعارات</strong>، فلا يبقى شيء يمكن إرساله إلى الجهاز بعد ذلك.</li>
      </ul>
      <p>
        ما يبقى: <strong>الطلبات والفواتير وسجلات الدفع</strong>، للمدة التي تفرضها الأنظمة
        المحاسبية والضريبية (البند 6). نقولها صراحة بدلاً من وعدٍ بمحوٍ كاملٍ لا نستطيع الوفاء به
        &mdash; وهذه السجلات لم تَعُد مرتبطة باسمك ولا برقمك.
      </p>
      <p>
        الحالة الوحيدة التي يُرفض فيها الحذف هي وجود <strong>طلب لم يكتمل بعد</strong>: قد يكون
        مندوب على الباب، أو مبلغ دُفع مقابل بضاعة لم تُسلَّم. أكمِل الطلب أو ألغِه، ثم أعِد
        المحاولة.
      </p>
      <p>
        حساب المندوب أو الموظف لا يُحذف من التطبيق: فهو سجل الفرع لعلاقة عمل، وإنهاؤه يجري من
        لوحة الإدارة بمسؤولٍ معروف.
      </p>

      <h2>9. الأطفال</h2>
      <p>
        الخدمة غير موجَّهة لمن هم دون الثامنة عشرة، ولا نجمع بياناتهم عن قصد. إن علمت بأن بيانات
        طفل وصلت إلينا فأبلغنا، ونحذفها.
      </p>

      <h2>10. تعديل هذه السياسة</h2>
      <p>
        قد نحدّث هذه الصفحة. تاريخ آخر تحديث مكتوب في أعلاها، وأي تغيير جوهري في ما نجمعه أو مع
        من نشاركه نُعلنه داخل التطبيق قبل أن يسري.
      </p>

      <h2>11. التواصل</h2>
      <p>
        لأي سؤال عن هذه السياسة أو عن بياناتك:
        <a href="mailto:${CONTACT_EMAIL}"><code>${CONTACT_EMAIL}</code></a>
      </p>

      <footer>جاك &mdash; المملكة العربية السعودية</footer>
    </main>
  </body>
</html>
`;
