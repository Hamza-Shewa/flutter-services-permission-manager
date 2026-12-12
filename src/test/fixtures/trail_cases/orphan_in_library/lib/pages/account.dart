class AccountPage extends StatelessWidget { const AccountPage({super.key}); Widget build(BuildContext c) => Container(); }

// Built by nobody, and the widget it builds is built by nobody else either.
class AccountActionRow extends StatelessWidget {
  const AccountActionRow({super.key});
  Widget build(BuildContext context) => Row(children: [
    TextButton(onPressed: () => context.push('/qr'), child: const Text('qr')),
    const QuickTransferButton(),
  ]);
}

class QuickTransferButton extends StatelessWidget {
  const QuickTransferButton({super.key});
  Widget build(BuildContext context) => TextButton(onPressed: () => context.push('/orders'), child: const Text('t'));
}

// Built only by a top-level function: who calls it is not known, so the library is still the best guess.
Widget accountBanner() => const _Banner();

class _Banner extends StatelessWidget {
  const _Banner();
  Widget build(BuildContext context) => TextButton(onPressed: () => context.push('/support'), child: const Text('b'));
}
