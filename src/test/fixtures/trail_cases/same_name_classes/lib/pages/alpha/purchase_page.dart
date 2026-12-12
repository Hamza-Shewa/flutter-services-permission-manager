// Not the page of the /purchase route: app.dart does not import this file.
class PurchasePage extends StatelessWidget {
  const PurchasePage({super.key});
  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => context.push('/old'), child: const Text('Old flow'));
}
