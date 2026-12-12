import 'result_page.dart';

class CartPage extends StatefulWidget {
  const CartPage({super.key});
  @override
  State<CartPage> createState() => _CartState();
}

class _CartState extends State<CartPage> {
  void _onFailure() => showResult(context, ok: false);
  @override
  Widget build(BuildContext context) => TextButton(onPressed: _onFailure, child: const Text('Retry'));
}
