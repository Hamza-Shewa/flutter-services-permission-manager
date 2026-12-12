class PurchasePage extends StatelessWidget {
  const PurchasePage({super.key});
  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => context.push('/done'), child: const Text('Buy'));
}
