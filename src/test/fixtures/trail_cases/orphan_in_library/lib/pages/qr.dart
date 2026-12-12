class QrPage extends StatelessWidget {
  const QrPage({super.key});
  Widget build(BuildContext c) => _qrRow();
}

// A class named like a function: `_qrRow()` reads as a call, so who builds it cannot be seen. Nothing is concluded.
class _qrRow extends StatelessWidget {
  Widget build(BuildContext context) => const _QrLabel();
}

class _QrLabel extends StatelessWidget {
  const _QrLabel();
  Widget build(BuildContext context) => TextButton(onPressed: () => context.push('/account'), child: const Text('a'));
}
