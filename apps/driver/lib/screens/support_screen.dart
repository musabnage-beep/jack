import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/api/api_exception.dart';
import '../core/phone.dart';
import '../data/support_repository.dart';
import '../models/support_channels.dart';
import '../state/async_value.dart';
import '../theme/colors.dart';
import '../theme/tokens.dart';
import '../widgets/error_view.dart';

/// الدعم والمساعدة.
///
/// Every channel on this screen came back from `GET /settings/support`, which
/// reads four rows somebody in the business configured. Nothing is hard-coded
/// and nothing is assembled: the WhatsApp URL arrives complete, because a number
/// turned into a `wa.me` link by two different apps is a link that is wrong in
/// one of them.
///
/// The empty state is a first-class answer rather than a failure. A store that
/// has configured no channels gets a sentence saying so and an instruction to
/// ring the branch - which is true, and useful. A placeholder number would be
/// neither: it would send a driver standing outside a customer's door to a
/// stranger's voicemail, and they would wait there believing help was coming.
class SupportScreen extends StatefulWidget {
  const SupportScreen({super.key});

  @override
  State<SupportScreen> createState() => _SupportScreenState();
}

class _SupportScreenState extends State<SupportScreen> {
  AsyncValue<SupportChannels> _channels =
      const AsyncValue<SupportChannels>.loading();

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    final SupportRepository repository = context.read<SupportRepository>();
    if (mounted) setState(() => _channels = _channels.toBusy());

    try {
      final SupportChannels channels = await repository.channels();
      if (mounted) {
        setState(() => _channels = AsyncValue<SupportChannels>.data(channels));
      }
    } on ApiException catch (error) {
      if (mounted) {
        setState(
          () => _channels = _channels.hasValue
              ? AsyncValue<SupportChannels>.data(_channels.valueOrNull!)
              : AsyncValue<SupportChannels>.failure(error),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('الدعم والمساعدة')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: switch (_channels) {
          AsyncFailure<SupportChannels>(:final ApiException error) => ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.only(top: Space.xl4),
            children: <Widget>[ErrorView(error: error, onRetry: _load)],
          ),
          AsyncIdle<SupportChannels>() || AsyncLoading<SupportChannels>() =>
            const Center(child: CircularProgressIndicator()),
          AsyncData<SupportChannels>(:final SupportChannels value) ||
          AsyncRefreshing<SupportChannels>(
            :final SupportChannels value,
          ) => _Channels(value),
        },
      ),
    );
  }
}

class _Channels extends StatelessWidget {
  const _Channels(this.channels);

  final SupportChannels channels;

  Future<void> _launch(BuildContext context, Uri uri, String onMissing) async {
    final ScaffoldMessengerState messenger = ScaffoldMessenger.of(context);
    final bool opened = await launchUrl(
      uri,
      mode: LaunchMode.externalApplication,
    ).catchError((Object _) => false);
    if (!opened) {
      messenger.showSnackBar(SnackBar(content: Text(onMissing)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    final String? phone = channels.phone;
    final String? whatsapp = channels.whatsappUrl;
    final String? email = channels.email;
    final String? hours = channels.hoursAr;

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(kScreenPadding),
      children: <Widget>[
        if (channels.isEmpty)
          const _Unconfigured()
        else ...<Widget>[
          if (hours != null) ...<Widget>[
            Card(
              child: Padding(
                padding: const EdgeInsets.all(Space.lg),
                child: Row(
                  children: <Widget>[
                    Icon(Icons.schedule_outlined, color: c.textSecondary),
                    const SizedBox(width: Space.md),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: <Widget>[
                          Text(
                            'ساعات الدعم',
                            style: text.labelMedium?.copyWith(
                              color: c.textSecondary,
                            ),
                          ),
                          const SizedBox(height: Space.xxs),
                          Text(hours, style: text.bodyMedium),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: Space.lg),
          ],
          if (phone != null)
            _ChannelTile(
              icon: Icons.call_outlined,
              title: 'اتصال بالدعم',
              // Formatted for reading, dialled from the raw value. The two are
              // different strings and only one of them belongs in a `tel:` URI.
              // Isolated, because this subtitle is laid out right-to-left and a
              // bare `+966…` renders its plus on the wrong end there.
              subtitle: formatSaudiPhoneLtr(phone),
              onTap: () => unawaited(
                _launch(
                  context,
                  Uri(scheme: 'tel', path: dialable(phone)),
                  'لا يوجد تطبيق اتصال على هذا الجهاز.',
                ),
              ),
            ),
          if (whatsapp != null)
            _ChannelTile(
              icon: Icons.chat_outlined,
              title: 'واتساب',
              subtitle: 'افتح محادثة مع الدعم',
              onTap: () => unawaited(
                _launch(
                  context,
                  Uri.parse(whatsapp),
                  'لا يوجد تطبيق واتساب على هذا الجهاز.',
                ),
              ),
            ),
          if (email != null)
            _ChannelTile(
              icon: Icons.mail_outline_rounded,
              title: 'البريد الإلكتروني',
              subtitle: email,
              onTap: () => unawaited(
                _launch(
                  context,
                  Uri(scheme: 'mailto', path: email),
                  'لا يوجد تطبيق بريد على هذا الجهاز.',
                ),
              ),
            ),
          const SizedBox(height: Space.lg),
          Text(
            // Said out loud, because a driver standing at a door needs to know
            // which problems this screen solves and which ones belong in a
            // report against the order itself.
            'للمشاكل المتعلقة بطلب محدد - عنوان غير صحيح، عميل لا يرد، تأخر '
            'المتجر - استخدم "الإبلاغ عن مشكلة" من شاشة الطلب حتى يراها الفرع '
            'ويتابعها.',
            style: text.bodySmall?.copyWith(color: c.textSecondary),
          ),
        ],
      ],
    );
  }
}

/// What the screen says when nobody has configured a channel.
class _Unconfigured extends StatelessWidget {
  const _Unconfigured();

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    final TextTheme text = Theme.of(context).textTheme;

    return Padding(
      padding: const EdgeInsets.only(top: Space.xl4),
      child: Column(
        children: <Widget>[
          Icon(Icons.support_agent_outlined, size: 56, color: c.textTertiary),
          const SizedBox(height: Space.lg),
          Text('لا توجد قناة دعم مُعدّة', style: text.titleMedium),
          const SizedBox(height: Space.sm),
          Text(
            'تواصل مع فرعك مباشرة. سيظهر رقم الدعم هنا بمجرد إعداده.',
            style: text.bodyMedium?.copyWith(color: c.textSecondary),
            textAlign: TextAlign.center,
          ),
        ],
      ),
    );
  }
}

class _ChannelTile extends StatelessWidget {
  const _ChannelTile({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final JackColors c = context.colors;
    return Card(
      margin: const EdgeInsets.only(bottom: Space.md),
      child: ListTile(
        leading: Icon(icon, color: c.onPrimarySurface),
        title: Text(title),
        subtitle: Text(
          subtitle,
          style: Theme.of(
            context,
          ).textTheme.bodySmall?.copyWith(color: c.textSecondary),
        ),
        trailing: Icon(Icons.chevron_left_rounded, color: c.textTertiary),
        onTap: onTap,
      ),
    );
  }
}
