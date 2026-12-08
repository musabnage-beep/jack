# نشر خادم Jack Market على AWS

دليل تنفيذي خطوة بخطوة لرفع `apps/api` إلى AWS، من حساب فارغ حتى
`https://api.jackmarket.sa/api/v1/health` يرد `200`.

> **الحالة في هذا الريبو:** `apps/api/Dockerfile` و `.dockerignore` موجودان الآن،
> لكن **لم يُبنَ أي منهما على هذا الجهاز** — Docker غير مثبّت على جهاز التطوير
> (قاعدة بيانات التطوير `embedded-postgres` وليست Docker). أول `docker build`
> حقيقي سيحدث في الخطوة 6 أو في GitHub Actions، وتوقّع جولة أو جولتين من
> التصحيح هناك. `aws --version` على الجهاز: **2.35.11**.

---

## المرحلة 0 — قرارات تُتخذ قبل أي أمر

### 0.1 المنطقة (Region)

**لا توجد منطقة AWS في السعودية.** تحقّقنا بـ `aws ec2 describe-regions --all-regions`
في 2026-11-05: 34 منطقة عالميًا، ولا شيء داخل المملكة. أعلنت أمازون عن منطقة سعودية
لكنها لم تُطلق، فأي خطة تنتظرها هي خطة بلا تاريخ. الاختيار إذن هو أقرب جار.

| المنطقة   | الكود          | المسافة من الرياض | زمن الاستجابة التقديري | App Runner متاح؟ |
| --------- | -------------- | ----------------- | ---------------------- | ---------------- |
| البحرين   | `me-south-1`   | ~400 كم           | الأدنى (~10–20ms)      | ❌               |
| الإمارات  | `me-central-1` | ~870 كم           | منخفض (~25–35ms)       | ❌               |
| فرانكفورت | `eu-central-1` | ~4,300 كم         | ~90–110ms              | ✅               |

**القرار: `me-south-1` (البحرين)** — الأقرب جغرافيًا للمملكة، وملاصقة للمنطقة
الشرقية. تطبيق توصيل يرسل موقع السائق كل بضع ثوانٍ، وكل جزء من الزمن في النبضة
يُحسّ على شاشة التتبع.

الثمن أن **AWS App Runner غير متاح في الشرق الأوسط** — لا في البحرين ولا في
الإمارات — أي أن الخيار الأبسط تشغيليًا (كونتينر واحد + HTTPS جاهز، بلا VPC ولا
ALB) غير مطروح، وسنستخدم **ECS Fargate + Application Load Balancer**. أكثر قطعًا
للتركيب، لكنه الطريق الوحيد الذي يبقي الخادم قرب المستخدمين.

> `me-south-1` أقدم من `me-central-1` وبعض الخدمات الحديثة تتأخر فيها. تحقّق من
> توفّر كل خدمة قبل الاعتماد عليها، وأهمها هنا **Aurora Serverless v2** (انظر 0.3)؛
> إن لم تكن متاحة فالبديل `db.t4g.micro` العادي. إن كانت الفجوة أوسع من ذلك فانتقل
> إلى `me-central-1` — الفرق 15ms، وهو أرخص من بناء حول خدمة ناقصة.

```bash
export AWS_REGION=me-south-1
export AWS_DEFAULT_REGION=me-south-1
```

### 0.2 البيئات

ابدأ بـ **Staging فقط**. ليس تدرّجًا شكليًا: الفرق بين `staging` و `production`
في هذا المشروع هو `OTP_TRANSPORT=dev` مقابل `twilio`، ومفاتيح Moyasar التجريبية
مقابل الحقيقية. تشغيل هذين على نفس البنية قبل أن تكون البنية مُجرَّبة يعني أن
أول خطأ في الإعداد سيكلّف رسالة SMS حقيقية أو عملية دفع حقيقية.

كل اسم في هذا الدليل مسبوق بـ `jack-staging-`. عند الإنتاج كرّر نفس الخطوات
بـ `jack-prod-` في **حساب AWS منفصل** (عبر AWS Organizations)، لا في نفس الحساب
بأسماء مختلفة — فصل الحسابات هو الشيء الوحيد الذي يمنع خطأ في أمر CLI من ضرب
الإنتاج.

### 0.3 التكلفة المتوقعة (Staging، تقديري)

| المورد                     | الحجم                               | $/شهر تقريبًا |
| -------------------------- | ----------------------------------- | ------------- |
| RDS PostgreSQL             | `db.t4g.micro`, 20GB gp3, Single-AZ | 16            |
| ECS Fargate                | 0.5 vCPU / 1GB, مهمة واحدة 24/7     | 18            |
| Application Load Balancer  | ثابت + LCU                          | 20            |
| ElastiCache Redis          | `cache.t4g.micro`                   | 13            |
| S3 + ECR + CloudWatch Logs | استخدام خفيف                        | 5             |
| **NAT Gateway**            | (اختياري — انظر 1.3)                | **35**        |

**≈ 72$/شهر بدون NAT، ≈ 107$ معه.** أرقام تقريبية وليست عرض سعر؛ راجع
Cost Explorer بعد أول أسبوع.

#### "ادفع بحسب الاستخدام" — ما هو صحيح منه وما ليس كذلك

طلبٌ معقول، لكن **أربعة من الستة أعلاه تُحتسب بالساعة لا بالطلب**، وتدفعها كاملة
وإن لم يفتح أحد التطبيق:

| المورد      | طبيعة الفاتورة                                                       |
| ----------- | -------------------------------------------------------------------- |
| ALB         | **ثابت** ~16$/شهر مقابل وجوده فقط، زائد LCU بالاستخدام               |
| RDS         | **بالساعة** طالما النسخة قائمة — لا علاقة لها بعدد الاستعلامات       |
| ElastiCache | **بالساعة** كذلك                                                     |
| Fargate     | **بالثانية** لكن المهمة تعمل 24/7 لتردّ على أي طلب، فهي ثابتة فعليًا |
| S3 / ECR    | ✅ بالاستخدام فعلًا (تخزين + نقل)                                    |
| CloudWatch  | ✅ بالاستخدام فعلًا (حجم السجلات)                                    |

ما يُقلّص الفاتورة الثابتة فعلًا، بالترتيب:

1. **Aurora Serverless v2 مع `min_capacity = 0`** بدل RDS الثابتة. تتوقف تلقائيًا
   بعد خمود، فلا تدفع إلا التخزين (~3$/شهر لـ 20GB). مثالي لـ staging الذي يُستخدم
   ساعات في اليوم. الثمن **بداية باردة ~15 ثانية** عند أول طلب بعد التوقف — مقبول
   في staging، **غير مقبول في الإنتاج**
2. **احذف ElastiCache في staging** واستخدم Redis داخل نفس مهمة Fargate، أو استبدله
   بذاكرة العملية. يوفّر 13$ ولا يغيّر سلوك التطبيق بمهمة واحدة
3. **بلا NAT Gateway** (الدليل أصلًا يوصي بذلك) — 35$ أغلى من كل ما سبق
4. **أوقف staging ليلًا**: `aws ecs update-service --desired-count 0` + إيقاف
   قاعدة البيانات. مهمة مجدولة توفّر ~60% إن كان الاستخدام نهاريًا

بهذا تنزل staging إلى **~25–35$/شهر** مع خمود فعلي. ما **لا** يمكن تصفيره هو الـ
ALB، وهو شرط HTTPS و WebSockets معًا.

**الإنتاج مختلف تمامًا:** لا تُطبّق 1 و4 عليه. مستخدم ينتظر 15 ثانية لأن قاعدة
البيانات كانت نائمة هو مستخدم خسرته، والتوفير 20$ لا يساوي ذلك.

---

## المرحلة 1 — أساس الحساب والأمان

### 1.1 إنشاء الحساب وتأمين الجذر

#### ما تحتاجه جاهزًا قبل أن تبدأ

| العنصر         | التفصيل                                                                 |
| -------------- | ----------------------------------------------------------------------- |
| بريد إلكتروني  | **لم يُستخدم** في أي حساب AWS آخر — AWS ترفضه بـ "already in use"       |
| بطاقة ائتمان   | **ائتمان أو Visa/Mastercard تدعم الشراء الدولي** — مدى المحلية لا تُقبل |
| رقم جوال       | يصلك عليه رمز تحقق (SMS أو اتصال صوتي)                                  |
| اسم الشركة     | كما في السجل التجاري، إن اخترت حساب Business                            |
| العنوان الوطني | المدينة/الرمز البريدي — يجب أن يطابق عنوان فاتورة البطاقة               |

> **البريد هو هوية الحساب ولا يُمكن دمج حسابين لاحقًا.** استخدم بريد **مجموعة**
> مثل `aws-root@jackmarket.sa` لا بريد شخص: موظف يغادر الشركة ومعه بريد حساب
> الجذر مشكلة لا حل لها. إن لم يكن النطاق جاهزًا، أنشئ بريدًا مخصصًا لهذا
> الغرض وحده ولا تستخدمه في أي شيء آخر.

#### الخطوات، بالترتيب

1. افتح `https://portal.aws.amazon.com/billing/signup`.
2. **Root user email address** + **AWS account name**: اكتب `jack-market`
   (اسم الحساب قابل للتغيير لاحقًا، البريد لا).
3. **Verify email address** — يصلك رمز من 6 أرقام. أدخله.
4. **كلمة سر حساب الجذر**: ولّدها من مدير كلمات السر (20+ محرفًا) ولا تحفظها
   في المتصفح. هذه الكلمة تملك الحساب بالكامل.
5. **نوع الحساب: Business** (لا Personal). الفوترة باسم الشركة، والفاتورة
   الضريبية تحتاج هذا.
6. **معلومات الاتصال**: الاسم، رقم الجوال بصيغة دولية `+966…`، والعنوان.
   يجب أن يطابق **عنوان فاتورة البطاقة** وإلا فُشل التحقق لاحقًا بلا سبب واضح.
7. **بيانات الدفع**: AWS تسحب **1 دولار** (أو 3) للتحقق وتُعيدها خلال أيام.
   إن رفضت البطاقة، فعّل الشراء الدولي من تطبيق بنكك ثم أعد المحاولة.
8. **التحقق من الهوية**: اختر SMS أو اتصال صوتي، وأدخل الرمز.
9. **خطة الدعم: Basic — مجانية.** لا تختر Developer (29$/شهر) الآن.
10. **Sign in to the Console** ببريد الجذر. قد تمرّ دقائق حتى يصبح الحساب
    نشطًا؛ إن رأيت "Your account is being activated" فانتظر بريد التأكيد
    (عادة دقائق، وقد تصل 24 ساعة).

#### تأمين الجذر — فورًا، قبل أي شيء آخر

1. **MFA على حساب الجذر**: أعلى اليمين → اسم الحساب → **Security credentials**
   → Multi-factor authentication → **Assign MFA device** → Authenticator app.
   امسح الـ QR بتطبيق مُصادقة، واحفظ **رمز الاسترداد** في مدير كلمات سر
   الشركة. فقدان جهاز الـ MFA دون رمز استرداد = استعادة عبر الدعم بالهوية.
2. **لا تُنشئ Access Key لحساب الجذر إطلاقًا.** إن وُجد واحد، احذفه. مفتاح
   الجذر لا تُحدّه صلاحية ولا يمكن تقييده.
3. **لا تسجّل الدخول بالجذر مرة أخرى** إلا للفوترة، أو تغيير خطة الدعم، أو
   إغلاق الحساب. كل العمل اليومي من §1.2.

#### تفعيل منطقة البحرين — خطوة إلزامية ينساها الجميع

`me-south-1` منطقة **opt-in**: غير مُفعّلة في الحسابات الجديدة، وأي أمر
تُرسله إليها قبل التفعيل يفشل بـ `AuthFailure` أو `UnrecognizedClientException`
— وهما رسالتان لا تذكران أن السبب هو عدم التفعيل.

```
Console → اسم الحساب (أعلى اليمين) → Account
→ AWS Regions → Middle East (Bahrain) me-south-1 → Enable
```

التفعيل **مجاني**، ويستغرق عادة **بضع دقائق وحتى 24 ساعة**. تحقّق منه:

```bash
aws account get-region-opt-status --region-name me-south-1
# ENABLED = جاهزة.  ENABLING = انتظر.  DISABLED = لم تُفعّل بعد
```

> التفعيل لا يُعكس فورًا: إلغاء التفعيل يتطلّب حذف كل مورد في المنطقة أولًا.
> هذا ليس قرارًا خطيرًا — المنطقة المُفعّلة الفارغة لا تُكلّف شيئًا.

### 1.2 مستخدم إداري عبر IAM Identity Center

```
IAM Identity Center → Enable
→ Permission sets → Create → AdministratorAccess
→ Users → Create user (اسمك، بريدك)
→ AWS accounts → اختر الحساب → Assign users → اربط المستخدم بـ AdministratorAccess
```

ستصلك رسالة تفعيل، ثم رابط دخول بالشكل
`https://d-xxxxxxxxxx.awsapps.com/start`.

اضبط الـ CLI عليه:

```bash
aws configure sso
# SSO session name: jack
# SSO start URL:    https://d-xxxxxxxxxx.awsapps.com/start
# SSO region:       me-south-1
# Account / Role:   اختر الحساب و AdministratorAccess
# CLI profile name: jack-staging

export AWS_PROFILE=jack-staging
aws sts get-caller-identity   # يجب أن يطبع Account و Arn
```

> `aws configure sso` يفتح المتصفح للموافقة. إن انتهت الجلسة لاحقًا:
> `aws sso login --profile jack-staging`.

احفظ رقم الحساب، ستحتاجه كثيرًا:

```bash
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
echo $ACCOUNT_ID
```

### 1.3 تنبيه ميزانية — قبل إنشاء أي مورد

```bash
cat > /tmp/budget.json <<'EOF'
{
  "BudgetName": "jack-staging-monthly",
  "BudgetLimit": { "Amount": "120", "Unit": "USD" },
  "TimeUnit": "MONTHLY",
  "BudgetType": "COST"
}
EOF

cat > /tmp/budget-notify.json <<'EOF'
[
  {
    "Notification": {
      "NotificationType": "ACTUAL",
      "ComparisonOperator": "GREATER_THAN",
      "Threshold": 80,
      "ThresholdType": "PERCENTAGE"
    },
    "Subscribers": [
      { "SubscriptionType": "EMAIL", "Address": "you@jackmarket.sa" }
    ]
  },
  {
    "Notification": {
      "NotificationType": "FORECASTED",
      "ComparisonOperator": "GREATER_THAN",
      "Threshold": 100,
      "ThresholdType": "PERCENTAGE"
    },
    "Subscribers": [
      { "SubscriptionType": "EMAIL", "Address": "you@jackmarket.sa" }
    ]
  }
]
EOF

aws budgets create-budget \
  --account-id "$ACCOUNT_ID" \
  --budget file:///tmp/budget.json \
  --notifications-with-subscribers file:///tmp/budget-notify.json
```

وفعّل أيضًا: `Billing → Cost Explorer → Enable`، و
`Billing → Billing preferences → Receive free tier usage alerts`.

---

## المرحلة 2 — الشبكة (VPC)

### 2.1 إنشاء الـ VPC

استخدم معالج الكونسول، فهو يُنشئ الـ route tables و IGW و NAT بشكل صحيح وهذا
أكثر موضع يُخطئ فيه الناس يدويًا:

```
VPC → Create VPC → VPC and more
  Name tag auto-generation : jack-staging
  IPv4 CIDR                : 10.20.0.0/16
  Availability Zones       : 2
  Public subnets           : 2
  Private subnets          : 2
  NAT gateways             : None          ← انظر الملاحظة أدناه
  VPC endpoints            : None
  DNS hostnames / DNS resolution : Enabled
```

**عن NAT Gateway:** مهمة Fargate في Subnet خاص بلا NAT لا تستطيع سحب الصورة من
ECR ولا الوصول إلى Moyasar أو Twilio. الخياران:

- **Staging (موصى به، أرخص بـ 35$):** شغّل مهمة ECS في **Public subnets** مع
  `assignPublicIp=ENABLED`. الحماية تأتي من Security Group الذي لا يقبل دخولًا
  إلا من الـ ALB. العنوان العام موجود للخروج فقط.
- **Production:** `NAT gateways: In 1 AZ` + مهام في Private subnets. ادفع الـ 35$.

سجّل المعرّفات:

```bash
export VPC_ID=vpc-xxxxxxxx
export SUBNET_A=subnet-xxxxxxxx   # public 1
export SUBNET_B=subnet-yyyyyyyy   # public 2
```

### 2.2 مجموعات الأمان — ثلاث مجموعات، لا واحدة

القاعدة: كل مصدر يُشار إليه **بمعرّف مجموعة أمان أخرى**، لا بـ CIDR. هكذا لا
يفتح أحد قاعدة البيانات للإنترنت بـ `0.0.0.0/0` عن طريق "تجربة سريعة".

```bash
# 1) ALB — المورد الوحيد المكشوف للإنترنت
export SG_ALB=$(aws ec2 create-security-group \
  --group-name jack-staging-alb --description "Public ALB" \
  --vpc-id "$VPC_ID" --query GroupId --output text)

aws ec2 authorize-security-group-ingress --group-id "$SG_ALB" \
  --protocol tcp --port 80 --cidr 0.0.0.0/0
aws ec2 authorize-security-group-ingress --group-id "$SG_ALB" \
  --protocol tcp --port 443 --cidr 0.0.0.0/0

# 2) API — يقبل 4000 من الـ ALB فقط
export SG_API=$(aws ec2 create-security-group \
  --group-name jack-staging-api --description "Fargate tasks" \
  --vpc-id "$VPC_ID" --query GroupId --output text)

aws ec2 authorize-security-group-ingress --group-id "$SG_API" \
  --protocol tcp --port 4000 --source-group "$SG_ALB"

# 3) البيانات — Postgres و Redis من الـ API فقط
export SG_DATA=$(aws ec2 create-security-group \
  --group-name jack-staging-data --description "RDS and ElastiCache" \
  --vpc-id "$VPC_ID" --query GroupId --output text)

aws ec2 authorize-security-group-ingress --group-id "$SG_DATA" \
  --protocol tcp --port 5432 --source-group "$SG_API"
aws ec2 authorize-security-group-ingress --group-id "$SG_DATA" \
  --protocol tcp --port 6379 --source-group "$SG_API"
```

---

## المرحلة 3 — قاعدة البيانات (RDS PostgreSQL 16)

`prisma/schema.prisma` يستهدف PostgreSQL، و`infra/docker-compose.yml` يستخدم
`postgres:16-alpine`. طابِق الإصدار الرئيسي.

```bash
# كلمة سر قوية، تُولَّد ولا تُكتب بيد
export DB_PASSWORD=$(openssl rand -base64 32 | tr -d '/+=' | cut -c1-32)
echo "$DB_PASSWORD"   # انسخها الآن إلى مدير كلمات السر، لن تظهر مرة أخرى

aws rds create-db-subnet-group \
  --db-subnet-group-name jack-staging-db \
  --db-subnet-group-description "Jack staging" \
  --subnet-ids "$SUBNET_A" "$SUBNET_B"

aws rds create-db-instance \
  --db-instance-identifier jack-staging-pg \
  --db-instance-class db.t4g.micro \
  --engine postgres \
  --engine-version 16.4 \
  --allocated-storage 20 \
  --storage-type gp3 \
  --storage-encrypted \
  --master-username jack \
  --master-user-password "$DB_PASSWORD" \
  --db-name jack_market \
  --db-subnet-group-name jack-staging-db \
  --vpc-security-group-ids "$SG_DATA" \
  --no-publicly-accessible \
  --backup-retention-period 7 \
  --preferred-backup-window "22:00-23:00" \
  --preferred-maintenance-window "fri:23:30-sat:00:30" \
  --no-multi-az \
  --auto-minor-version-upgrade \
  --deletion-protection
```

ملاحظات على الخيارات، لأن كلًا منها قرار:

- `--no-publicly-accessible` — لا عنوان عام للقاعدة. الوصول من جهازك يتم عبر
  **SSM port forwarding** (الخطوة 8.3)، لا بفتح القاعدة للإنترنت.
- `--storage-encrypted` — تشفير at-rest. **لا يمكن تفعيله لاحقًا** على نسخة
  قائمة إلا بنسخ snapshot واستعادته. فعّله الآن.
- `--deletion-protection` — يمنع `delete-db-instance` حتى تُطفأ الحماية صراحة.
- `--backup-retention-period 7` — نوافذ الصيانة بتوقيت UTC، أي أن 22:00 UTC =
  01:00 بتوقيت السعودية، وهي أهدأ ساعة لمتجر توصيل.
- `--no-multi-az` — للـ staging فقط. في الإنتاج استخدم `--multi-az`.

انتظر ثم خذ العنوان:

```bash
aws rds wait db-instance-available --db-instance-identifier jack-staging-pg

export DB_HOST=$(aws rds describe-db-instances \
  --db-instance-identifier jack-staging-pg \
  --query 'DBInstances[0].Endpoint.Address' --output text)
echo "$DB_HOST"
```

سلسلة الاتصال — لاحظ `sslmode=require`:

```
postgresql://jack:<DB_PASSWORD>@<DB_HOST>:5432/jack_market?schema=public&sslmode=require
```

> إن احتوت كلمة السر على رموز، رمّزها URL-encoding. سطر `tr -d '/+='` أعلاه
> موجود تحديدًا ليمنع هذه المشكلة.

---

## المرحلة 4 — Redis (ElastiCache)

`.env.example` يقول بوضوح: Redis اختياري لنسخة واحدة، و**مطلوب في الإنتاج** كي
تتشارك النسخ حدود المعدّل و حالة socket.io. بما أننا سنُشغّل أكثر من مهمة يومًا
ما، أنشئه الآن.

```bash
aws elasticache create-cache-subnet-group \
  --cache-subnet-group-name jack-staging-redis \
  --cache-subnet-group-description "Jack staging" \
  --subnet-ids "$SUBNET_A" "$SUBNET_B"

aws elasticache create-replication-group \
  --replication-group-id jack-staging-redis \
  --replication-group-description "Jack staging" \
  --engine redis \
  --engine-version 7.1 \
  --cache-node-type cache.t4g.micro \
  --num-node-groups 1 \
  --replicas-per-node-group 0 \
  --cache-subnet-group-name jack-staging-redis \
  --security-group-ids "$SG_DATA" \
  --transit-encryption-enabled \
  --transit-encryption-mode required
```

```bash
export REDIS_HOST=$(aws elasticache describe-replication-groups \
  --replication-group-id jack-staging-redis \
  --query 'ReplicationGroups[0].NodeGroups[0].PrimaryEndpoint.Address' --output text)
```

مع `transit-encryption-enabled` تصبح السلسلة **`rediss://`** بحرفي s، لا
`redis://`:

```
rediss://<REDIS_HOST>:6379
```

> خطأ شائع هنا: ترك `redis://` مع تشفير مفعّل. `ioredis` سيفشل بـ
> `Connection reset by peer` دون رسالة مفيدة.

---

## المرحلة 5 — التخزين (S3)

`.env.example` يدعم `STORAGE_DRIVER=s3`. استخدمه — القرص المحلي لمهمة Fargate
يختفي مع كل نشر، وأي صورة منتج رفعها موظف ستضيع.

```bash
export BUCKET=jack-staging-media-$ACCOUNT_ID

aws s3api create-bucket --bucket "$BUCKET" \
  --region "$AWS_REGION" \
  --create-bucket-configuration LocationConstraint="$AWS_REGION"

aws s3api put-bucket-encryption --bucket "$BUCKET" \
  --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'

aws s3api put-public-access-block --bucket "$BUCKET" \
  --public-access-block-configuration \
  'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true'

aws s3api put-bucket-versioning --bucket "$BUCKET" \
  --versioning-configuration Status=Enabled
```

الوصول إلى الملفات يكون عبر **CloudFront + Origin Access Control** أو عبر
**presigned URLs**، لا بجعل الدلو عامًا. لـ staging ابدأ بالـ presigned URLs
(لا بنية إضافية)، واضبط:

```
STORAGE_DRIVER=s3
S3_REGION=me-south-1
S3_BUCKET=<BUCKET>
S3_PUBLIC_URL=https://<BUCKET>.s3.me-south-1.amazonaws.com
```

`S3_ACCESS_KEY_ID` و `S3_SECRET_ACCESS_KEY` **اتركهما فارغين**. المهمة ستحمل
IAM Task Role (الخطوة 7.1) و SDK سيلتقط الصلاحيات تلقائيًا؛ مفتاح ثابت داخل
Secrets Manager هو سرّ إضافي يجب تدويره بلا سبب.

---

## المرحلة 6 — بناء الصورة ورفعها إلى ECR

### 6.1 مستودع ECR

```bash
aws ecr create-repository \
  --repository-name jack/api \
  --image-scanning-configuration scanOnPush=true \
  --encryption-configuration encryptionType=AES256

export ECR=$ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com/jack/api
echo "$ECR"
```

سياسة دورة حياة تمنع نمو التكلفة بلا حد:

```bash
aws ecr put-lifecycle-policy --repository-name jack/api --lifecycle-policy-text '{
  "rules": [{
    "rulePriority": 1,
    "description": "Keep the last 20 images",
    "selection": { "tagStatus": "any", "countType": "imageCountMoreThan", "countNumber": 20 },
    "action": { "type": "expire" }
  }]
}'
```

### 6.2 البناء والدفع

من **جذر الريبو**، لا من `apps/api` — الـ Dockerfile يشرح السبب في أول سطر فيه:

```bash
cd "C:/Users/musab nage/Documents/jack"

aws ecr get-login-password --region "$AWS_REGION" \
  | docker login --username AWS --password-stdin "$ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com"

export TAG=$(git rev-parse --short HEAD)

# Fargate تعمل على linux/amd64. إن بنيت على Mac بمعالج Apple فأنت على arm64
# والمهمة ستفشل بـ "exec format error" - وهي رسالة لا تذكر المعمارية إطلاقًا.
docker buildx build \
  --platform linux/amd64 \
  -f apps/api/Dockerfile \
  -t "$ECR:$TAG" -t "$ECR:latest" \
  --push .
```

> **وسم بـ `git rev-parse --short HEAD`، لا بـ `latest` وحدها.** مهمة ECS تُنشر
> بمعرّف الصورة؛ لو كان الوسم `latest` دائمًا فلا يمكنك التراجع إلى النسخة
> السابقة لأنك لا تعرف أيّها كانت.

### 6.3 أول بناء سيفشل غالبًا

لم يُبنَ هذا الـ Dockerfile على هذا الجهاز. الأعطال المتوقعة وعلاجها:

| العطل                                  | السبب                                        | العلاج                                                     |
| -------------------------------------- | -------------------------------------------- | ---------------------------------------------------------- |
| `Cannot find module '@jack/contracts'` | `turbo --filter=@jack/api...` لم يبنِ الحزمة | تأكد من وجود النقاط الثلاث `...` بعد اسم الفلتر            |
| آلاف أخطاء `no-unsafe-*`               | لم يُشغَّل `prisma generate`                 | السطر `db:generate` موجود — تحقق أنه قبل `turbo run build` |
| `argon2` يفشل في البناء                | صورة Alpine/musl                             | الـ Dockerfile يستخدم `bookworm-slim` عمدًا                |
| `Prisma ... libssl`                    | OpenSSL مفقود                                | `apt-get install openssl` موجود في طبقة `base`             |
| `ERR_PNPM_OUTDATED_LOCKFILE`           | `pnpm-lock.yaml` لا يطابق الـ package.json   | شغّل `pnpm install` محليًا و commit القفل                  |

---

## المرحلة 7 — الأدوار والأسرار

### 7.1 دورا IAM

**Execution role** — لـ ECS نفسها: تسحب الصورة، وتقرأ الأسرار، وتكتب السجلات.

```bash
cat > /tmp/ecs-trust.json <<'EOF'
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Service": "ecs-tasks.amazonaws.com" },
    "Action": "sts:AssumeRole"
  }]
}
EOF

aws iam create-role --role-name jack-staging-ecs-execution \
  --assume-role-policy-document file:///tmp/ecs-trust.json

aws iam attach-role-policy --role-name jack-staging-ecs-execution \
  --policy-arn arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy
```

**Task role** — للتطبيق نفسه: S3 فقط. لا شيء غيره.

```bash
aws iam create-role --role-name jack-staging-api-task \
  --assume-role-policy-document file:///tmp/ecs-trust.json

cat > /tmp/s3-policy.json <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::$BUCKET/*"
    },
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket"],
      "Resource": "arn:aws:s3:::$BUCKET"
    }
  ]
}
EOF

aws iam put-role-policy --role-name jack-staging-api-task \
  --policy-name s3-media --policy-document file:///tmp/s3-policy.json
```

### 7.2 الأسرار في Secrets Manager

وَلِّد أسرار JWT كما يقول `.env.example` حرفيًا:

```bash
export JWT_ACCESS=$(openssl rand -base64 48)
export JWT_REFRESH=$(openssl rand -base64 48)
```

> **استخدم سرّين مختلفين.** الفصل بينهما هو ما يجعل access token مسروقًا غير
> قابل للتحويل إلى refresh token.

سرّ واحد لكل قيمة حساسة — لا JSON واحد كبير. ECS تحقن كل مفتاح كمتغيّر بيئة
مستقل، وسرّ لكل قيمة يعني أن تدوير مفتاح Moyasar لا يلمس أسرار JWT:

```bash
secret () {
  aws secretsmanager create-secret --name "jack/staging/$1" --secret-string "$2" \
    --query ARN --output text
}

export S_DB=$(secret DATABASE_URL "postgresql://jack:$DB_PASSWORD@$DB_HOST:5432/jack_market?schema=public&sslmode=require")
export S_REDIS=$(secret REDIS_URL "rediss://$REDIS_HOST:6379")
export S_JWT_A=$(secret JWT_ACCESS_SECRET "$JWT_ACCESS")
export S_JWT_R=$(secret JWT_REFRESH_SECRET "$JWT_REFRESH")
export S_MOYASAR=$(secret MOYASAR_SECRET_KEY "sk_test_xxx")
export S_MOYASAR_WH=$(secret MOYASAR_WEBHOOK_SECRET "whsec_xxx")
export S_TWILIO_SID=$(secret TWILIO_ACCOUNT_SID "ACxxx")
export S_TWILIO_TOKEN=$(secret TWILIO_AUTH_TOKEN "xxx")
export S_SENTRY=$(secret SENTRY_DSN "https://...@sentry.io/...")
```

امنح execution role حق قراءتها فقط:

```bash
cat > /tmp/secrets-policy.json <<EOF
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["secretsmanager:GetSecretValue"],
    "Resource": "arn:aws:secretsmanager:$AWS_REGION:$ACCOUNT_ID:secret:jack/staging/*"
  }]
}
EOF

aws iam put-role-policy --role-name jack-staging-ecs-execution \
  --policy-name read-staging-secrets --policy-document file:///tmp/secrets-policy.json
```

---

## المرحلة 8 — ECS: العنقود، المهمة، الهجرات

### 8.1 العنقود ومجموعة السجلات

```bash
aws ecs create-cluster --cluster-name jack-staging \
  --capacity-providers FARGATE --settings name=containerInsights,value=enabled

aws logs create-log-group --log-group-name /ecs/jack-staging-api
aws logs put-retention-policy --log-group-name /ecs/jack-staging-api --retention-in-days 30
```

> `retention-in-days` ليس تفصيلًا: مجموعة سجلات بلا سياسة احتفاظ تحتفظ **للأبد**
> وتتحول إلى بند ثابت متزايد في الفاتورة.

### 8.2 تعريف المهمة

```bash
cat > /tmp/taskdef.json <<EOF
{
  "family": "jack-staging-api",
  "networkMode": "awsvpc",
  "requiresCompatibilities": ["FARGATE"],
  "cpu": "512",
  "memory": "1024",
  "runtimePlatform": { "cpuArchitecture": "X86_64", "operatingSystemFamily": "LINUX" },
  "executionRoleArn": "arn:aws:iam::$ACCOUNT_ID:role/jack-staging-ecs-execution",
  "taskRoleArn": "arn:aws:iam::$ACCOUNT_ID:role/jack-staging-api-task",
  "containerDefinitions": [
    {
      "name": "api",
      "image": "$ECR:$TAG",
      "essential": true,
      "portMappings": [{ "containerPort": 4000, "protocol": "tcp" }],
      "environment": [
        { "name": "NODE_ENV",               "value": "production" },
        { "name": "API_PORT",               "value": "4000" },
        { "name": "API_URL",                "value": "https://api-staging.jackmarket.sa" },
        { "name": "CORS_ORIGINS",           "value": "https://employee-staging.jackmarket.sa,https://admin-staging.jackmarket.sa" },
        { "name": "JWT_ACCESS_TTL",         "value": "900" },
        { "name": "JWT_REFRESH_TTL",        "value": "2592000" },
        { "name": "OTP_TTL_SECONDS",        "value": "300" },
        { "name": "OTP_MAX_ATTEMPTS",       "value": "5" },
        { "name": "OTP_TRANSPORT",          "value": "twilio" },
        { "name": "PAYMENT_PROVIDER",       "value": "moyasar" },
        { "name": "STORAGE_DRIVER",         "value": "s3" },
        { "name": "S3_REGION",              "value": "$AWS_REGION" },
        { "name": "S3_BUCKET",              "value": "$BUCKET" },
        { "name": "S3_PUBLIC_URL",          "value": "https://$BUCKET.s3.$AWS_REGION.amazonaws.com" },
        { "name": "NOMINATIM_BASE_URL",     "value": "https://nominatim.openstreetmap.org" },
        { "name": "GEOCODING_USER_AGENT",   "value": "JackMarket/1.0 (ops@jackmarket.sa)" },
        { "name": "LOG_LEVEL",              "value": "info" },
        { "name": "RATE_LIMIT_TTL_SECONDS", "value": "60" },
        { "name": "RATE_LIMIT_LIMIT",       "value": "120" }
      ],
      "secrets": [
        { "name": "DATABASE_URL",           "valueFrom": "$S_DB" },
        { "name": "REDIS_URL",              "valueFrom": "$S_REDIS" },
        { "name": "JWT_ACCESS_SECRET",      "valueFrom": "$S_JWT_A" },
        { "name": "JWT_REFRESH_SECRET",     "valueFrom": "$S_JWT_R" },
        { "name": "MOYASAR_SECRET_KEY",     "valueFrom": "$S_MOYASAR" },
        { "name": "MOYASAR_WEBHOOK_SECRET", "valueFrom": "$S_MOYASAR_WH" },
        { "name": "TWILIO_ACCOUNT_SID",     "valueFrom": "$S_TWILIO_SID" },
        { "name": "TWILIO_AUTH_TOKEN",      "valueFrom": "$S_TWILIO_TOKEN" },
        { "name": "SENTRY_DSN",             "valueFrom": "$S_SENTRY" }
      ],
      "healthCheck": {
        "command": ["CMD-SHELL", "node -e \\"fetch('http://127.0.0.1:4000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))\\""],
        "interval": 30, "timeout": 5, "retries": 3, "startPeriod": 60
      },
      "logConfiguration": {
        "logDriver": "awslogs",
        "options": {
          "awslogs-group": "/ecs/jack-staging-api",
          "awslogs-region": "$AWS_REGION",
          "awslogs-stream-prefix": "api"
        }
      }
    }
  ]
}
EOF

aws ecs register-task-definition --cli-input-json file:///tmp/taskdef.json
```

نقاط تستحق الانتباه:

- **`OTP_TRANSPORT=twilio`.** القيمة `dev` تطبع الرمز في السجل
  (`[dev-otp] <phone> -> <code>`) ولا ترسله. تركها في بيئة متصلة بالإنترنت يعني
  أن أي شخص يقرأ CloudWatch يستطيع الدخول بأي حساب.
- **`CORS_ORIGINS` بلا `*`.** التعليق في `.env.example` صريح: لا wildcards في
  الإنتاج، و `main.ts` يُفعّل `credentials: true` — ومع ذلك يصبح `*` ثغرة فعلية.
- **`startPeriod: 60`** — أول إقلاع يشمل اتصال Prisma و Redis. فحص صحة بلا فترة
  سماح يقتل المهمة قبل أن تنتهي من الإقلاع، في حلقة لا تنتهي.
- **لا `MOYASAR_PUBLISHABLE_KEY` في الأسرار** — هو مفتاح عام يذهب للعميل.

### 8.3 تشغيل الهجرات (قبل الخدمة)

هذا هو سبب بقاء devDependencies في الصورة: `prisma` أداة تطوير، و
`migrate deploy` يحتاجها.

```bash
aws ecs run-task \
  --cluster jack-staging \
  --task-definition jack-staging-api \
  --launch-type FARGATE \
  --network-configuration "awsvpcConfiguration={subnets=[$SUBNET_A,$SUBNET_B],securityGroups=[$SG_API],assignPublicIp=ENABLED}" \
  --overrides '{"containerOverrides":[{"name":"api","command":["pnpm","exec","prisma","migrate","deploy"]}]}'
```

تابع النتيجة في CloudWatch:

```bash
aws logs tail /ecs/jack-staging-api --follow --since 10m
```

> **`migrate deploy` فقط. ليس `migrate dev` ولا `migrate reset`.**
> `migrate dev` قد يُنشئ هجرة جديدة أو يُعيد ضبط القاعدة عند اكتشاف انحراف،
> و`reset` يحذف كل شيء. ولاحظ أن `20261014…_reassignment_status_event` هجرة
> تُضيّق قيدًا — راجع ترتيب الهجرات قبل أي نشر إنتاجي.
>
> وتذكّر قاعدة Postgres المعروفة في هذا المشروع: `ALTER TYPE … ADD VALUE` لا
> يمكن **استخدامه** في نفس المعاملة، لذلك أي نوع enum جديد يحتاج ملفَّي هجرة.

**للوصول إلى القاعدة من جهازك** (مثلًا لتشغيل `db:seed` أو `prisma studio`) —
دون فتحها للإنترنت، استخدم مضيف SSM وسيطًا:

```bash
aws ssm start-session \
  --target i-0bastionhost \
  --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters "{\"host\":[\"$DB_HOST\"],\"portNumber\":[\"5432\"],\"localPortNumber\":[\"5433\"]}"
```

ثم اتصل محليًا بـ `localhost:5433`. (يتطلب نسخة EC2 صغيرة بدور
`AmazonSSMManagedInstanceCore`، أو استخدم `ecs execute-command` على مهمة قائمة.)

### 8.4 موازن الحمل والخدمة

```bash
export TG_ARN=$(aws elbv2 create-target-group \
  --name jack-staging-api \
  --protocol HTTP --port 4000 --vpc-id "$VPC_ID" --target-type ip \
  --health-check-path /api/v1/health \
  --health-check-interval-seconds 30 \
  --healthy-threshold-count 2 --unhealthy-threshold-count 3 \
  --matcher HttpCode=200 \
  --query 'TargetGroups[0].TargetGroupArn' --output text)

export ALB_ARN=$(aws elbv2 create-load-balancer \
  --name jack-staging-alb --type application --scheme internet-facing \
  --subnets "$SUBNET_A" "$SUBNET_B" --security-groups "$SG_ALB" \
  --query 'LoadBalancers[0].LoadBalancerArn' --output text)

export ALB_DNS=$(aws elbv2 describe-load-balancers --load-balancer-arns "$ALB_ARN" \
  --query 'LoadBalancers[0].DNSName' --output text)

# مستمع HTTP مؤقت حتى تجهز الشهادة
aws elbv2 create-listener --load-balancer-arn "$ALB_ARN" \
  --protocol HTTP --port 80 \
  --default-actions Type=forward,TargetGroupArn="$TG_ARN"
```

أنشئ الخدمة:

```bash
aws ecs create-service \
  --cluster jack-staging \
  --service-name api \
  --task-definition jack-staging-api \
  --launch-type FARGATE \
  --desired-count 1 \
  --network-configuration "awsvpcConfiguration={subnets=[$SUBNET_A,$SUBNET_B],securityGroups=[$SG_API],assignPublicIp=ENABLED}" \
  --load-balancers "targetGroupArn=$TG_ARN,containerName=api,containerPort=4000" \
  --health-check-grace-period-seconds 90 \
  --deployment-configuration "maximumPercent=200,minimumHealthyPercent=100" \
  --enable-execute-command

aws ecs wait services-stable --cluster jack-staging --services api
curl -i "http://$ALB_DNS/api/v1/health"
```

- `minimumHealthyPercent=100` + `maximumPercent=200` = نشر بلا انقطاع: المهمة
  الجديدة تصبح صحيّة قبل أن تُسحب القديمة.
- `--enable-execute-command` يتيح `aws ecs execute-command … --command "/bin/sh"`
  للدخول إلى حاوية حيّة عند التشخيص.

### 8.5 WebSockets

التطبيق يستخدم `socket.io` (`RealtimeIoAdapter`) وتطبيق السائق يبقى متصلًا.
الـ ALB يدعم WebSocket تلقائيًا، لكن **مهلة الخمول الافتراضية 60 ثانية**
ستقطع الاتصالات الهادئة:

```bash
aws elbv2 modify-load-balancer-attributes --load-balancer-arn "$ALB_ARN" \
  --attributes Key=idle_timeout.timeout_seconds,Value=300
```

ومع أكثر من مهمة، **Redis adapter إلزامي** — وإلا وصل حدث لسائق متصل بالمهمة
الأولى ولم يصل لمن هو على الثانية. هذا بالضبط ما يحذّر منه `.env.example`.

---

## المرحلة 9 — النطاق و HTTPS

### 9.1 الشهادة

```bash
export CERT_ARN=$(aws acm request-certificate \
  --domain-name api-staging.jackmarket.sa \
  --validation-method DNS \
  --query CertificateArn --output text)

aws acm describe-certificate --certificate-arn "$CERT_ARN" \
  --query 'Certificate.DomainValidationOptions[0].ResourceRecord'
```

أضف سجل `CNAME` المطبوع لدى مزوّد النطاق، ثم:

```bash
aws acm wait certificate-validated --certificate-arn "$CERT_ARN"
```

> الشهادة يجب أن تكون في **نفس منطقة الـ ALB** (`me-south-1`). شهادات
> CloudFront وحدها تُطلب من `us-east-1`.

### 9.2 مستمع HTTPS وإعادة التوجيه

```bash
aws elbv2 create-listener --load-balancer-arn "$ALB_ARN" \
  --protocol HTTPS --port 443 \
  --certificates CertificateArn="$CERT_ARN" \
  --ssl-policy ELBSecurityPolicy-TLS13-1-2-2021-06 \
  --default-actions Type=forward,TargetGroupArn="$TG_ARN"

# حوّل 80 من forward إلى redirect
export L80=$(aws elbv2 describe-listeners --load-balancer-arn "$ALB_ARN" \
  --query 'Listeners[?Port==`80`].ListenerArn' --output text)

aws elbv2 modify-listener --listener-arn "$L80" \
  --default-actions '[{"Type":"redirect","RedirectConfig":{"Protocol":"HTTPS","Port":"443","StatusCode":"HTTP_301"}}]'
```

### 9.3 سجل DNS

`CNAME` من `api-staging.jackmarket.sa` إلى `$ALB_DNS` (أو سجل Alias من نوع A
إن كان النطاق في Route 53).

```bash
curl -i https://api-staging.jackmarket.sa/api/v1/health
```

---

## المرحلة 10 — المراقبة

```bash
aws cloudwatch put-metric-alarm \
  --alarm-name jack-staging-api-5xx \
  --metric-name HTTPCode_Target_5XX_Count --namespace AWS/ApplicationELB \
  --statistic Sum --period 300 --threshold 10 \
  --comparison-operator GreaterThanThreshold --evaluation-periods 1 \
  --treat-missing-data notBreaching \
  --dimensions Name=LoadBalancer,Value=$(echo "$ALB_ARN" | cut -d: -f6 | cut -d/ -f2-)

aws cloudwatch put-metric-alarm \
  --alarm-name jack-staging-api-no-healthy-targets \
  --metric-name HealthyHostCount --namespace AWS/ApplicationELB \
  --statistic Minimum --period 60 --threshold 1 \
  --comparison-operator LessThanThreshold --evaluation-periods 2 \
  --dimensions Name=TargetGroup,Value=$(echo "$TG_ARN" | cut -d: -f6) \
               Name=LoadBalancer,Value=$(echo "$ALB_ARN" | cut -d: -f6 | cut -d/ -f2-)
```

أضف أيضًا إنذارات على `CPUUtilization` و `FreeStorageSpace` و
`DatabaseConnections` لـ RDS، واربطها بموضوع SNS يصل بريدك.

السجلات منظّمة JSON عبر `pino`، و`main.ts` يحذف `authorization` و `cookie` و
`set-cookie` و `password` و `otp` قبل الكتابة — تحقّق من ذلك بعينك في أول
نشر، فهو خط الدفاع بين CloudWatch وبيانات العملاء.

---

## المرحلة 11 — النشر الآلي من GitHub Actions

### 11.1 OIDC بدل مفاتيح ثابتة

```bash
aws iam create-open-id-connect-provider \
  --url https://token.actions.githubusercontent.com \
  --client-id-list sts.amazonaws.com \
  --thumbprint-list 6938fd4d98bab03faadb97b34396831e3780aea1

cat > /tmp/gh-trust.json <<EOF
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Federated": "arn:aws:iam::$ACCOUNT_ID:oidc-provider/token.actions.githubusercontent.com" },
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": {
      "StringEquals": { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
      "StringLike": { "token.actions.githubusercontent.com:sub": "repo:musabnage-beep/jack:ref:refs/heads/main" }
    }
  }]
}
EOF

aws iam create-role --role-name jack-staging-github-deploy \
  --assume-role-policy-document file:///tmp/gh-trust.json
```

> شرط `sub` مقيّد بـ `refs/heads/main` تحديدًا. بدونه يستطيع أي فرع — وأي PR من
> fork — أن ينتحل الدور وينشر.

امنحه صلاحيات ECR push و `ecs:UpdateService` و `ecs:RegisterTaskDefinition`
و `iam:PassRole` على الدورين فقط.

### 11.2 سير العمل

أضف `deploy-staging.yml` منفصلًا، **ولا تلمس `.github/workflows/ci.yml`** —
فرقه الوحيد محليًا هو CRLF، و`git status` يُظهره معدّلًا بـ 0 أسطر محتوى. هذا
متوقّع وليس اتساخًا.

ترتيب الخطوات الصحيح في الوظيفة:

1. `aws-actions/configure-aws-credentials` بـ `role-to-assume` و
   `permissions: { id-token: write, contents: read }`.
2. `aws-actions/amazon-ecr-login`.
3. `docker buildx build --platform linux/amd64 --push`.
4. **`run-task` للهجرات، والانتظار حتى `exitCode == 0`.**
5. `register-task-definition` بالصورة الجديدة، ثم `update-service`.
6. `aws ecs wait services-stable`.

الخطوة 4 قبل 5 وليس بعدها: المخطط يسبق الكود. والعكس يعني نسخة جديدة تستعلم عن
أعمدة لم تُنشأ بعد.

> لاحظ أن CI الحالي **لا يُشغّل الـ 963 فحصًا** من `verify:*` ولا يبني APK.
> النشر الآلي لا يغيّر ذلك؛ تبقى هذه الفجوة قائمة.

---

## المرحلة 12 — ما بعد النشر

### 12.1 قائمة تحقق

- [ ] `curl https://api-staging.jackmarket.sa/api/v1/health` → `200`
- [ ] `/api/docs` يرد **404** (Swagger مُعطّل عندما `NODE_ENV=production` — تحقق)
- [ ] `OTP_TRANSPORT` ليس `dev`
- [ ] لا يوجد `[dev-otp]` في CloudWatch
- [ ] `CORS_ORIGINS` بلا `*`، ورفض من أصل غير مُدرج
- [ ] RDS غير عامة، و `deletion-protection` مفعّلة
- [ ] نسخة احتياطية أولى ظهرت في Automated backups
- [ ] تنبيه الميزانية وصل بريدك فعليًا (جرّبه)
- [ ] webhook الدفع من Moyasar يصل ويُوقَّع بنجاح — `rawBody` في `main.ts` موجود
      لهذا السبب تحديدًا

### 12.2 تحديث تطبيقي Flutter

`Env.apiUrl` في `lib/core/config/env.dart` يفترض `http://10.0.2.2:4000/api/v1`
وهو عنوان المحاكي فقط:

```bash
flutter build apk --release \
  --dart-define=API_URL=https://api-staging.jackmarket.sa/api/v1
```

ونقطتان معروفتان في هذا الريبو:

- `usesCleartextTraffic="true"` موجود في `src/debug/` و `src/profile/` فقط.
  مع HTTPS لم يعد له أثر، وإصدار release يرفض HTTP الصريح كما يجب — لا تنقله
  إلى `src/main`.
- على هذا الجهاز `flutter build apk` يحتاج
  `TEMP='C:\jtmp' TMP='C:\jtmp'` كبادئة، وإلا فشل بـ
  `Unable to establish loopback connection`.

### 12.3 الإنتاج — ما يتغيّر

|                  | Staging              | Production                              |
| ---------------- | -------------------- | --------------------------------------- |
| حساب AWS         | مشترك                | **منفصل**                               |
| RDS              | Single-AZ, t4g.micro | **Multi-AZ**, t4g.small+, PITR 30 يومًا |
| Fargate          | مهمة واحدة           | **≥ 2** عبر AZ مختلفين + Auto Scaling   |
| الشبكة           | Public subnets       | **Private + NAT**                       |
| Redis            | عقدة واحدة           | نسخة احتياطية + Multi-AZ                |
| Moyasar / Twilio | مفاتيح تجريبية       | مفاتيح حقيقية                           |
| WAF              | لا                   | **AWS WAF** على الـ ALB                 |

### 12.4 الإيقاف والحذف

بالترتيب، وإلا علقت موارد تُفوتر:

```bash
aws ecs update-service --cluster jack-staging --service api --desired-count 0
aws ecs delete-service --cluster jack-staging --service api --force
aws elbv2 delete-listener --listener-arn <443> && aws elbv2 delete-listener --listener-arn "$L80"
aws elbv2 delete-load-balancer --load-balancer-arn "$ALB_ARN"
aws elbv2 delete-target-group --target-group-arn "$TG_ARN"
aws elasticache delete-replication-group --replication-group-id jack-staging-redis
aws rds modify-db-instance --db-instance-identifier jack-staging-pg --no-deletion-protection --apply-immediately
aws rds delete-db-instance --db-instance-identifier jack-staging-pg \
  --final-db-snapshot-identifier jack-staging-final-$(date +%Y%m%d)
```

> **خذ snapshot نهائية دائمًا.** `--skip-final-snapshot` قرار لا رجعة فيه، وهو
> مكتوب هنا فقط لتعرف أن تتجنّبه.
