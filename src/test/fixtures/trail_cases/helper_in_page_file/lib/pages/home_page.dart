import 'result_page.dart';

class HomePage extends StatelessWidget {
  const HomePage({super.key});
  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => showResult(context, ok: true), child: const Text('Pay'));
}
