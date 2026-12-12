class ResultPage extends StatelessWidget { const ResultPage({super.key}); Widget build(BuildContext context) => const _Body(); }
class _Body extends StatelessWidget { const _Body(); Widget build(BuildContext context) => TextButton(onPressed: () => context.go('/login'), child: Text('h')); }
